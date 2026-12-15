import { readFileSync } from 'node:fs';

import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Logger } from 'pino';

import { delay } from '../common/utils/async.js';
import type { AppConfig } from '../config/index.js';
import type { MetricsRecorder } from '../observability/metrics.js';

import { instrumentPool } from './db-instrumentation.js';
import type { Database } from './schema.js';
import { installTransactionCorrelation } from './transaction-correlation.js';

export interface DatabaseHandle {
  readonly db: Kysely<Database>;
  /** Cheap connectivity probe used by readiness checks. */
  ping(): Promise<void>;
  /** Retries `ping` at startup so the app tolerates the database starting slowly. */
  waitUntilReady(): Promise<void>;
  /** Drains the pool. Call once during shutdown. */
  close(): Promise<void>;
}

function buildSslOptions(config: AppConfig['database']['ssl']): pg.PoolConfig['ssl'] {
  switch (config.mode) {
    case 'disable':
      return false;
    case 'require':
      // Encrypted but unverified. Allowed only outside staging/production (see env.schema.ts).
      return { rejectUnauthorized: false };
    case 'verify-full':
      return {
        rejectUnauthorized: true,
        ...(config.caFile ? { ca: readFileSync(config.caFile, 'utf8') } : {}),
      };
  }
}

export function createDatabase(
  config: AppConfig,
  logger: Logger,
  metrics?: MetricsRecorder,
): DatabaseHandle {
  installTransactionCorrelation();
  const log = logger.child({ component: 'database' });
  const { database } = config;

  const pool = new pg.Pool({
    connectionString: database.url,
    ssl: buildSslOptions(database.ssl),
    max: database.pool.max,
    idleTimeoutMillis: database.pool.idleTimeoutMs,
    connectionTimeoutMillis: database.pool.connectionTimeoutMs,
    // Server-side guards so a runaway query or abandoned transaction cannot hold resources.
    statement_timeout: database.statementTimeoutMs,
    idle_in_transaction_session_timeout: database.statementTimeoutMs * 2,
    application_name: `${config.app.name}:${config.env}`,
    // TCP keepalive so idle sockets survive NAT/firewall timeouts and dead peers are noticed.
    keepAlive: true,
  });

  if (metrics) instrumentPool(pool, { metrics, slowQueryMs: database.slowQueryMs });

  // Errors on idle clients (e.g. the server restarted) must not crash the process.
  pool.on('error', (error) => {
    log.error({ err: error }, 'idle database client error');
  });

  // The pool only listens for errors while a client is idle. A client that is checked out (held
  // by a job or transaction between queries) would otherwise emit an unhandled 'error' and crash
  // the process. The work using it still fails on its next query and is retried by its caller.
  pool.on('connect', (client) => {
    client.on('error', (error) => {
      log.warn({ err: error }, 'database client connection lost');
    });
  });

  const db = new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
    log(event) {
      // SQL text only. Parameters may contain personal data and are never logged.
      if (event.level === 'error') {
        log.error(
          { err: event.error, durationMs: event.queryDurationMillis, sql: event.query.sql },
          'query failed',
        );
      } else if (event.queryDurationMillis >= database.slowQueryMs) {
        log.warn({ durationMs: event.queryDurationMillis, sql: event.query.sql }, 'slow query');
      }
    },
  });

  const ping = async () => {
    await sql`select 1`.execute(db);
  };

  return {
    db,
    ping,
    async waitUntilReady() {
      const { retries, retryDelayMs } = database.startup;
      for (let attempt = 0; ; attempt++) {
        try {
          await ping();
          // Pinned to info so it prints even when LOG_LEVEL hides other info logs.
          log.child({}, { level: 'info' }).info('database connected');
          return;
        } catch (error: unknown) {
          if (attempt >= retries) {
            log.fatal({ err: error }, 'database unreachable, giving up');
            throw error;
          }
          log.warn({ err: error, attempt: attempt + 1, retries }, 'database not ready, retrying');
          await delay(retryDelayMs);
        }
      }
    },
    async close() {
      await db.destroy();
      log.info('database pool closed');
    },
  };
}

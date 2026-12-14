import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { type Logger, pino } from 'pino';

import { type App, buildApp } from '../../src/app.js';
import { type CacheService, disabledCacheService } from '../../src/common/cache/index.js';
import { type PasswordHasher, ScryptPasswordHasher } from '../../src/common/security/password.js';
import { NoSessionResolver, type SessionResolver } from '../../src/common/security/session.js';
import { type AppConfig, loadConfig } from '../../src/config/index.js';
import {
  EmptyTenantSettingsProvider,
  StaticFeatureFlagProvider,
} from '../../src/config/settings.js';
import { createDatabase } from '../../src/database/client.js';
import { createIntegrations, type Integrations } from '../../src/integrations/index.js';
import { DbSessionResolver } from '../../src/modules/auth/index.js';
import { DbTenantSettingsProvider } from '../../src/modules/system-settings/index.js';
import { AuditService, InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { DatabaseAuditSink } from '../../src/observability/audit/database-audit-sink.js';
import { type HealthCheck, HealthRegistry } from '../../src/observability/health.js';
import { type MetricsRecorder, NoopMetricsRecorder } from '../../src/observability/metrics.js';
import { createQueueRuntime, type QueueRuntime } from '../../src/queue/index.js';

/** Minimal valid environment for tests. The database URL is never connected to unless a test pings it. */
export const TEST_ENV: Readonly<Record<string, string>> = {
  APP_ENV: 'test',
  DATABASE_URL: 'postgres://oes:oes@127.0.0.1:1/oes_test',
  DATABASE_SSL_MODE: 'disable',
  COOKIE_SECRET: 'test-only-cookie-secret-0123456789abcdef',
  LOG_LEVEL: 'silent',
  CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
  RATE_LIMIT_MAX: '1000',
};

export const ALLOWED_ORIGIN = 'http://localhost:5173';

export function testConfig(overrides: Readonly<Record<string, string>> = {}): AppConfig {
  return loadConfig({ ...TEST_ENV, ...overrides }, '0.0.0-test');
}

export interface InjectOptions {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Objects are sent as JSON; strings and Buffers are sent as-is. */
  readonly payload?: unknown;
  /** Sent as a `Cookie` header (values are sent as given; signed cookies stay signed). */
  readonly cookies?: Readonly<Record<string, string>>;
}

/** One parsed `Set-Cookie` header. `maxAge` is in seconds, as on the wire. */
export interface ResponseCookie {
  readonly name: string;
  readonly value: string;
  readonly httpOnly: boolean;
  readonly sameSite: string | undefined;
  readonly path: string | undefined;
  readonly maxAge: number | undefined;
}

export interface InjectResponse {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
  /** The body as received, for binary responses (`body` is UTF-8 decoded). */
  readonly rawBody: Buffer;
  readonly cookies: readonly ResponseCookie[];
  /** Parses the body; `T` is an unchecked assertion for test readability. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  json<T = unknown>(): T;
}

export interface TestApp extends App {
  /** Sends a real HTTP request to the app over loopback (127.0.0.1). */
  inject(options: InjectOptions): Promise<InjectResponse>;
}

export interface TestAppOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly sessionResolver?: SessionResolver;
  /** Use the real PostgreSQL session resolver (login tests). Ignored when `sessionResolver` is set. */
  readonly dbSessions?: boolean;
  /** Read tenant settings from `system_settings` (PostgreSQL suites). Default: no settings. */
  readonly dbSettings?: boolean;
  /** Defaults to scrypt with low cost parameters, so tests stay fast. */
  readonly passwordHasher?: PasswordHasher;
  readonly healthChecks?: readonly HealthCheck[];
  /** Also write audit events to `audit_events` (PostgreSQL suites that read the history). */
  readonly databaseAudit?: boolean;
  /** Registers extra routes (e.g. a probe route) on the root router. */
  readonly routes?: (app: App) => void;
  /** The cache (default: disabled, every read goes to PostgreSQL). */
  readonly cache?: CacheService;
  /** The queue runtime (default: the PostgreSQL broker on the test database). */
  readonly queue?: (db: TestDb) => QueueRuntime;
  /** Replaces individual integration adapters (e.g. a face-match provider that mismatches). */
  readonly integrations?: Partial<Integrations>;
  /** The application logger (default: silent). Structured-logging tests capture the lines. */
  readonly logger?: (config: AppConfig) => Logger;
  /** The metrics recorder (default: a no-op). Observability tests pass a PrometheusMetricsRecorder. */
  readonly metrics?: MetricsRecorder;
}

type TestDb = ReturnType<typeof createDatabase>['db'];

function parseSetCookie(header: string): ResponseCookie {
  const [pair = '', ...attributes] = header.split(';').map((part) => part.trim());
  const separator = pair.indexOf('=');
  const attribute = (name: string) =>
    attributes
      .find((item) => item.toLowerCase().startsWith(`${name.toLowerCase()}=`))
      ?.slice(name.length + 1);
  const maxAge = attribute('Max-Age');
  return {
    name: pair.slice(0, separator),
    value: decodeURIComponent(pair.slice(separator + 1)),
    httpOnly: attributes.some((item) => item.toLowerCase() === 'httponly'),
    sameSite: attribute('SameSite'),
    path: attribute('Path'),
    maxAge: maxAge === undefined ? undefined : Number(maxAge),
  };
}

function request(port: number, options: InjectOptions): Promise<InjectResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.cookies) {
    headers.cookie = Object.entries(options.cookies)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join('; ');
  }
  let body: string | Buffer | undefined;
  if (typeof options.payload === 'string' || Buffer.isBuffer(options.payload)) {
    body = options.payload;
  } else if (options.payload !== undefined) {
    body = JSON.stringify(options.payload);
    headers['content-type'] ??= 'application/json';
  }
  if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));

  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: options.method, path: options.url, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString('utf8');
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: text,
            rawBody: raw,
            cookies: (res.headers['set-cookie'] ?? []).map(parseSetCookie),
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
            json: <T>() => JSON.parse(text) as T,
          });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

export async function buildTestApp(options: TestAppOptions = {}) {
  const config = testConfig(options.env);
  const logger = options.logger?.(config) ?? pino({ level: 'silent' });
  const metrics = options.metrics ?? new NoopMetricsRecorder();
  const database = createDatabase(config, logger, options.metrics);
  const auditSink = new InMemoryAuditSink();
  const health = new HealthRegistry();
  for (const check of options.healthChecks ?? [
    { name: 'database', critical: true, check: () => Promise.resolve() },
  ]) {
    health.register(check);
  }

  const app = buildApp({
    config,
    logger,
    db: database.db,
    integrations: { ...createIntegrations(config, logger), ...options.integrations },
    audit: new AuditService(
      options.databaseAudit ? new DatabaseAuditSink(database.db, auditSink) : auditSink,
    ),
    sessionResolver:
      options.sessionResolver ??
      (options.dbSessions
        ? new DbSessionResolver({ db: database.db, config })
        : new NoSessionResolver()),
    passwordHasher: options.passwordHasher ?? new ScryptPasswordHasher({ logN: 10 }),
    featureFlags: new StaticFeatureFlagProvider(config.featureFlags),
    tenantSettings: options.dbSettings
      ? new DbTenantSettingsProvider({ db: database.db, logger })
      : new EmptyTenantSettingsProvider(),
    metrics,
    health,
    cache: options.cache ?? disabledCacheService(logger, metrics),
    queue:
      options.queue?.(database.db) ??
      createQueueRuntime(config, database.db, metrics),
  });
  options.routes?.(app);
  app.onClose(() => database.db.destroy());

  let port: number | undefined;
  const testApp: TestApp = Object.assign(app, {
    async inject(injectOptions: InjectOptions) {
      if (port === undefined) {
        await app.listen({ host: '127.0.0.1', port: 0 });
        port = (app.server.address() as AddressInfo).port;
      }
      return request(port, injectOptions);
    },
  });
  return { app: testApp, config, auditSink };
}

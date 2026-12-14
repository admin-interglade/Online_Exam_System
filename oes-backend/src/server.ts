import closeWithGrace from 'close-with-grace';

import { buildApp } from './app.js';
import { createCacheService } from './common/cache/index.js';
import { ScryptPasswordHasher } from './common/security/password.js';
import { ConfigValidationError, loadConfig } from './config/index.js';
import { StaticFeatureFlagProvider } from './config/settings.js';
import { createDatabase } from './database/client.js';
import { createIntegrations } from './integrations/index.js';
import { DbSessionResolver } from './modules/auth/index.js';
import { appModules } from './modules/index.js';
import { DbTenantSettingsProvider } from './modules/system-settings/index.js';
import { AuditService, LogAuditSink } from './observability/audit/audit-service.js';
import { DatabaseAuditSink } from './observability/audit/database-audit-sink.js';
import { HealthRegistry } from './observability/health.js';
import { logLevelControllerFor } from './observability/log-level.js';
import { createLogger } from './observability/logger.js';
import { NoopMetricsRecorder } from './observability/metrics.js';
import { createQueueRuntime, planBackgroundWork } from './queue/index.js';

/** Process entry point: validate config, connect, compose dependencies, listen, shut down cleanly. */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error: unknown) {
    if (error instanceof ConfigValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config);
  // Remembers the configured level, so a temporary runtime change can always revert to it.
  logLevelControllerFor(logger);
  const database = createDatabase(config, logger);
  await database.waitUntilReady();

  const health = new HealthRegistry((name, error) => {
    logger.warn({ err: error, check: name }, 'health check failed');
  });
  health.register({ name: 'database', critical: true, check: () => database.ping() });

  // Redis is not critical: an outage degrades readiness (reads fall back to PostgreSQL) instead
  // of taking every instance out of the load balancer at once.
  const metrics = new NoopMetricsRecorder();
  const cache = createCacheService(config, logger, metrics);
  await cache.connect();
  if (cache.enabled) {
    health.register({
      name: 'redis',
      critical: false,
      timeoutMs: 1_000,
      check: async () => {
        const result = await cache.healthCheck();
        if (result.status !== 'healthy') throw new Error('redis ping failed');
      },
    });
  } else if (config.isDeployed) {
    logger.warn('REDIS_URL is not set: the distributed cache is disabled');
  }

  // Message queue (docs/message-queue.md). Requests never wait on the broker: work is recorded
  // with an outbox event in PostgreSQL, so a broker outage only delays processing. With SQS the
  // broker is a separate service, reported as a non-critical readiness check.
  const queue = createQueueRuntime(config, database.db, metrics);
  if (queue.broker.provider === 'sqs') {
    health.register({
      name: 'queue',
      critical: false,
      timeoutMs: 2_000,
      check: () => queue.broker.ping(),
    });
  }

  const logSink = new LogAuditSink(logger);
  const auditSink =
    config.audit.sink === 'database' ? new DatabaseAuditSink(database.db, logSink) : logSink;

  const app = buildApp({
    config,
    logger,
    db: database.db,
    integrations: createIntegrations(config, logger),
    audit: new AuditService(auditSink, config.audit.enabled),
    sessionResolver: new DbSessionResolver({ db: database.db, config }),
    passwordHasher: new ScryptPasswordHasher(),
    featureFlags: new StaticFeatureFlagProvider(config.featureFlags),
    tenantSettings: new DbTenantSettingsProvider({
      db: database.db,
      logger,
      cache,
      cacheTtlSeconds: config.cache.ttlSeconds.config,
    }),
    metrics,
    health,
    cache,
    queue,
  });
  // What this process runs in the background: polled jobs, queue consumers (one worker pool per
  // queue), the outbox relay and the queue monitor. All of them stop, finishing the work in
  // hand, before the broker and the database pool close.
  const work = planBackgroundWork({
    jobs: appModules.flatMap((module) => module.jobs?.(app.deps) ?? []),
    config,
    runtime: queue,
    db: database.db,
    logger,
    metrics,
  });
  if (work.consumerConnections > config.database.pool.max - 2) {
    logger.warn(
      { consumerConnections: work.consumerConnections, poolMax: config.database.pool.max },
      'queue consumer concurrency can use most of the database pool; raise DATABASE_POOL_MAX or ' +
        'lower QUEUE_*_CONCURRENCY',
    );
  }
  app.onClose(async () => {
    await Promise.all([
      ...work.consumers.map((consumer) => consumer.stop()),
      ...work.pollers.map((worker) => worker.stop()),
    ]);
  });
  app.onClose(() => queue.broker.close());
  app.onClose(() => cache.close());
  app.onClose(() => database.close());

  closeWithGrace({ delay: config.server.shutdownGraceMs, logger }, async ({ signal, err }) => {
    if (err) logger.fatal({ err }, 'fatal error, shutting down');
    else logger.info({ signal }, 'shutdown signal received, draining');
    await app.close();
  });

  await app.listen({ host: config.server.host, port: config.server.port });
  for (const worker of work.pollers) worker.start();
  for (const consumer of work.consumers) consumer.start();
  logger.info(
    {
      port: config.server.port,
      tls: config.server.tls !== null,
      docs: config.docs.openApiEnabled,
      queueProvider: queue.broker.provider,
      consumedQueues: work.consumers.map((consumer) => consumer.queue),
    },
    'server ready',
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Startup failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});

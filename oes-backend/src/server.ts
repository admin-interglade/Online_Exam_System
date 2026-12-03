import closeWithGrace from 'close-with-grace';

import { buildApp } from './app.js';
import { ScryptPasswordHasher } from './common/security/password.js';
import { ConfigValidationError, loadConfig } from './config/index.js';
import { StaticFeatureFlagProvider } from './config/settings.js';
import { createDatabase } from './database/client.js';
import { createIntegrations } from './integrations/index.js';
import { DbSessionResolver } from './modules/auth/index.js';
import { DbTenantSettingsProvider } from './modules/system-settings/index.js';
import { AuditService, LogAuditSink } from './observability/audit/audit-service.js';
import { DatabaseAuditSink } from './observability/audit/database-audit-sink.js';
import { HealthRegistry } from './observability/health.js';
import { createLogger } from './observability/logger.js';
import { NoopMetricsRecorder } from './observability/metrics.js';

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
  const database = createDatabase(config, logger);
  await database.waitUntilReady();

  const health = new HealthRegistry((name, error) => {
    logger.warn({ err: error, check: name }, 'health check failed');
  });
  health.register({ name: 'database', critical: true, check: () => database.ping() });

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
    tenantSettings: new DbTenantSettingsProvider({ db: database.db, logger }),
    metrics: new NoopMetricsRecorder(),
    health,
  });
  app.onClose(() => database.close());

  closeWithGrace({ delay: config.server.shutdownGraceMs, logger }, async ({ signal, err }) => {
    if (err) logger.fatal({ err }, 'fatal error, shutting down');
    else logger.info({ signal }, 'shutdown signal received, draining');
    await app.close();
  });

  await app.listen({ host: config.server.host, port: config.server.port });
  logger.info(
    {
      port: config.server.port,
      tls: config.server.tls !== null,
      docs: config.docs.openApiEnabled,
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

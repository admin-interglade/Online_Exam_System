import { pino } from 'pino';

import { type App, buildApp } from '../../src/app.js';
import { NoSessionResolver, type SessionResolver } from '../../src/common/security/session.js';
import { type AppConfig, loadConfig } from '../../src/config/index.js';
import {
  EmptyTenantSettingsProvider,
  StaticFeatureFlagProvider,
} from '../../src/config/settings.js';
import { createDatabase } from '../../src/database/client.js';
import { createIntegrations } from '../../src/integrations/index.js';
import { AuditService, InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { type HealthCheck, HealthRegistry } from '../../src/observability/health.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';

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

export interface TestAppOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly sessionResolver?: SessionResolver;
  readonly healthChecks?: readonly HealthCheck[];
  /** Registers extra routes (e.g. a probe route) before the app is sealed. */
  readonly routes?: (app: App) => void;
}

export async function buildTestApp(options: TestAppOptions = {}) {
  const config = testConfig(options.env);
  const logger = pino({ level: 'silent' });
  const database = createDatabase(config, logger);
  const auditSink = new InMemoryAuditSink();
  const health = new HealthRegistry();
  for (const check of options.healthChecks ?? [
    { name: 'database', critical: true, check: () => Promise.resolve() },
  ]) {
    health.register(check);
  }

  const app = await buildApp({
    config,
    logger,
    db: database.db,
    integrations: createIntegrations(config, logger),
    audit: new AuditService(auditSink),
    sessionResolver: options.sessionResolver ?? new NoSessionResolver(),
    featureFlags: new StaticFeatureFlagProvider(config.featureFlags),
    tenantSettings: new EmptyTenantSettingsProvider(),
    metrics: new NoopMetricsRecorder(),
    health,
  });
  options.routes?.(app);
  app.addHook('onClose', async () => {
    await database.db.destroy();
  });
  await app.ready();
  return { app, config, auditSink };
}

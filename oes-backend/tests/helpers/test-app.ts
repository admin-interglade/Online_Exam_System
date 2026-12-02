import http from 'node:http';
import type { AddressInfo } from 'node:net';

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

export interface InjectOptions {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Objects are sent as JSON; strings are sent as-is. */
  readonly payload?: unknown;
}

export interface InjectResponse {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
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
  readonly healthChecks?: readonly HealthCheck[];
  /** Registers extra routes (e.g. a probe route) on the root router. */
  readonly routes?: (app: App) => void;
}

function request(port: number, options: InjectOptions): Promise<InjectResponse> {
  const headers: Record<string, string> = { ...options.headers };
  let body: string | undefined;
  if (typeof options.payload === 'string') {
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
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: text,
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
  const logger = pino({ level: 'silent' });
  const database = createDatabase(config, logger);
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
    integrations: createIntegrations(config, logger),
    audit: new AuditService(auditSink),
    sessionResolver: options.sessionResolver ?? new NoSessionResolver(),
    featureFlags: new StaticFeatureFlagProvider(config.featureFlags),
    tenantSettings: new EmptyTenantSettingsProvider(),
    metrics: new NoopMetricsRecorder(),
    health,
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

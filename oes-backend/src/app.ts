import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

import Fastify, { LogController } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { SessionResolver } from './common/security/session.js';
import type { AppConfig } from './config/index.js';
import type { FeatureFlagProvider, TenantSettingsProvider } from './config/settings.js';
import type { Database } from './database/schema.js';
import type { Integrations } from './integrations/index.js';
import { registerErrorHandling } from './middleware/error-handler.js';
import { generateRequestId, registerRequestContext } from './middleware/request-context.js';
import { registerSecurity } from './middleware/security.js';
import type { Auditor } from './observability/audit/audit-service.js';
import type { HealthRegistry } from './observability/health.js';
import type { MetricsRecorder } from './observability/metrics.js';
import { registerRoutes } from './routes/index.js';
import { registerOpenApi } from './routes/openapi.js';

import './types/fastify.js';

/** Everything the HTTP layer needs. Built in `server.ts` (or by tests) and injected here. */
export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly db: Kysely<Database>;
  readonly integrations: Integrations;
  readonly audit: Auditor;
  readonly sessionResolver: SessionResolver;
  readonly featureFlags: FeatureFlagProvider;
  readonly tenantSettings: TenantSettingsProvider;
  readonly metrics: MetricsRecorder;
  readonly health: HealthRegistry;
}

function createServerFactory(config: AppConfig) {
  const { tls } = config.server;
  return (handler: http.RequestListener): http.Server => {
    if (!tls) return http.createServer(handler);
    return https.createServer(
      { cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile), minVersion: 'TLSv1.2' },
      handler,
    );
  };
}

/** Builds a fully configured, not-yet-listening Fastify instance. */
export async function buildApp(deps: AppDependencies) {
  const { config } = deps;

  const { trustProxy } = config.server;

  const app = Fastify<http.Server>({
    loggerInstance: deps.logger,
    genReqId: generateRequestId,
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
    serverFactory: createServerFactory(config),
    // A hop count becomes a function: Fastify's types only model the boolean/list forms.
    trustProxy:
      typeof trustProxy === 'number'
        ? (_address: string, hop: number) => hop < trustProxy
        : trustProxy,
    bodyLimit: config.server.bodyLimitBytes,
    requestTimeout: config.server.requestTimeoutMs,
    keepAliveTimeout: config.server.keepAliveTimeoutMs,
    connectionTimeout: config.server.requestTimeoutMs,
    forceCloseConnections: 'idle',
    return503OnClosing: true,
    routerOptions: { ignoreTrailingSlash: true, maxParamLength: 200 },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.decorate('deps', deps);
  app.decorateRequest('principal', null);

  registerRequestContext(app);
  registerErrorHandling(app);
  await registerSecurity(app, config);
  await registerOpenApi(app, config);
  await registerRoutes(app, config);

  // Fail readiness first, so load balancers stop routing before connections close.
  app.addHook('preClose', async () => {
    deps.health.markShuttingDown();
  });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;

import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

import express, { type Express } from 'express';
import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { CacheService } from './common/cache/index.js';
import { AppError } from './common/errors/app-error.js';
import { ApiRouter, type RouteRecord } from './common/http/api-router.js';
import type { PasswordHasher } from './common/security/password.js';
import type { SessionResolver } from './common/security/session.js';
import type { AppConfig } from './config/index.js';
import type { FeatureFlagProvider, TenantSettingsProvider } from './config/settings.js';
import type { Database } from './database/schema.js';
import type { Integrations } from './integrations/index.js';
import { correlationMiddleware } from './middleware/correlation.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { errorLoggerMiddleware } from './middleware/error-logger.middleware.js';
import { metricsMiddleware } from './middleware/metrics.middleware.js';
import { requestContext } from './middleware/request-context.js';
import { requestLoggerMiddleware } from './middleware/request-logger.middleware.js';
import { registerSecurity } from './middleware/security.js';
import type { Auditor } from './observability/audit/audit-service.js';
import type { HealthRegistry } from './observability/health.js';
import type { MetricsRecorder } from './observability/metrics.js';
import { setMetrics } from './observability/metrics.js';
import { metricsHandler } from './observability/metrics-endpoint.js';
import type { QueueRuntime } from './queue/index.js';
import { registerRoutes } from './routes/index.js';
import { buildOpenApiDocument, type OpenApiDocument, registerOpenApi } from './routes/openapi.js';

import './types/express.js';

/** Everything the HTTP layer needs. Built in `server.ts` (or by tests) and injected here. */
export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly db: Kysely<Database>;
  readonly integrations: Integrations;
  readonly audit: Auditor;
  readonly sessionResolver: SessionResolver;
  readonly passwordHasher: PasswordHasher;
  readonly featureFlags: FeatureFlagProvider;
  readonly tenantSettings: TenantSettingsProvider;
  readonly metrics: MetricsRecorder;
  readonly health: HealthRegistry;
  /** Distributed cache (docs/caching.md). Disabled (always a miss) when REDIS_URL is unset. */
  readonly cache: CacheService;
  /** Message queue (docs/message-queue.md): broker, publisher and dead letters. */
  readonly queue: QueueRuntime;
}

export interface App {
  readonly express: Express;
  /** HTTP(S) server wrapping the Express app. Not listening until `listen()`. */
  readonly server: http.Server;
  readonly deps: AppDependencies;
  /** Root router. Routes added here, even after build (tests do), run the full pipeline. */
  readonly api: ApiRouter;
  openApiDocument(): OpenApiDocument;
  /** Registers cleanup that runs after the server stops accepting connections. */
  onClose(hook: () => Promise<void>): void;
  listen(options: { readonly host: string; readonly port: number }): Promise<void>;
  /** Fails readiness, stops accepting requests, drains, then runs `onClose` hooks. Idempotent. */
  close(): Promise<void>;
}

function createServer(config: AppConfig, handler: http.RequestListener): http.Server {
  const { tls } = config.server;
  const server = tls
    ? https.createServer(
        { cert: readFileSync(tls.certFile), key: readFileSync(tls.keyFile), minVersion: 'TLSv1.2' },
        handler,
      )
    : http.createServer(handler);
  server.requestTimeout = config.server.requestTimeoutMs;
  server.headersTimeout = Math.min(60_000, config.server.requestTimeoutMs);
  server.keepAliveTimeout = config.server.keepAliveTimeoutMs;
  server.timeout = config.server.requestTimeoutMs;
  return server;
}

/** Builds a fully configured, not-yet-listening application. */
export function buildApp(deps: AppDependencies): App {
  const { config } = deps;
  const routes: RouteRecord[] = [];
  const api = new ApiRouter(routes);
  const closeHooks: (() => Promise<void>)[] = [];
  let closing = false;
  let closed: Promise<void> | undefined;

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  // `simple` (node:querystring) never builds nested objects from `a[b]=c`.
  app.set('query parser', 'simple');
  // false, a hop count, or a list of proxy IPs/CIDRs. Drives `request.ip` and `request.protocol`.
  app.set('trust proxy', config.server.trustProxy);

  setMetrics(deps.metrics);
  app.use(correlationMiddleware(deps));
  app.use(metricsMiddleware(deps));
  app.use(requestLoggerMiddleware());
  app.use((_request, response, next) => {
    if (!closing) {
      next();
      return;
    }
    response.setHeader('connection', 'close');
    throw new AppError('SERVICE_UNAVAILABLE');
  });
  registerSecurity(app, config);
  // Prometheus scrape endpoint: bearer token, not part of the API or its OpenAPI document.
  app.get('/metrics', metricsHandler(deps));
  app.use(
    express.json({
      limit: config.server.bodyLimitBytes,
      // Webhook signatures cover the exact bytes received, so those routes keep them.
      verify: (request, _response, buffer) => {
        if (request.url?.includes('/webhooks/')) (request as express.Request).rawBody = buffer;
      },
    }),
  );
  app.use(requestContext);

  const openApiDocument = () => buildOpenApiDocument(routes, config);
  registerOpenApi(app, config, openApiDocument);
  registerRoutes(api, config, deps);
  app.use(api.router);

  app.use(notFoundHandler);
  app.use(errorLoggerMiddleware);
  app.use(errorHandler);

  const server = createServer(config, app);

  return {
    express: app,
    server,
    deps,
    api,
    openApiDocument,
    onClose(hook) {
      closeHooks.push(hook);
    },
    listen({ host, port }) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    },
    close() {
      closed ??= (async () => {
        // Fail readiness first, so load balancers stop routing before connections close.
        deps.health.markShuttingDown();
        closing = true;
        if (server.listening) {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => {
              if (error) reject(error);
              else resolve();
            });
            server.closeIdleConnections();
          });
        }
        for (const hook of closeHooks) await hook();
      })();
      return closed;
    },
  };
}

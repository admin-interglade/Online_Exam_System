// Type-only imports are erased at runtime, so this file creates no import cycle with app.ts.
import type { Span } from '@opentelemetry/api';
import type { Logger } from 'pino';

import type { AppDependencies } from '../app.js';
import type { Principal } from '../common/security/principal.js';
import type { RequestContext } from '../observability/request-context.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** This request's own id: the caller's `X-Request-Id` when log-safe, otherwise `req_<ulid>`. */
    id: string;
    /** The business operation: the caller's `X-Correlation-ID` when valid, otherwise `cor_<ulid>`. */
    correlationId: string;
    /** The route template the request matched (`/api/v1/x/:id`); set by the router. */
    routeTemplate?: string;
    /** The server span of this request (OpenTelemetry), created by `metricsMiddleware`. */
    otelSpan?: Span;
    /** The operation context (log fields); set by `requestContext`. */
    opContext?: RequestContext;
    /** Request-scoped logger; every line carries `correlationId`. */
    log: Logger;
    /** Composition root. Guards and handlers read collaborators from here, never from globals. */
    deps: AppDependencies;
    /** Set by `requireAuth`/`requireAccess`. `null` on routes that don't authenticate. */
    principal: Principal | null;
    /** The exact request bytes. Set only on webhook routes, for signature verification. */
    rawBody?: Buffer;
  }
}

export {};

// Type-only imports are erased at runtime, so this file creates no import cycle with app.ts.
import type { Logger } from 'pino';

import type { AppDependencies } from '../app.js';
import type { Principal } from '../common/security/principal.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Correlation ID: the caller's `X-Request-Id` when it is log-safe, otherwise a UUID. */
    id: string;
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

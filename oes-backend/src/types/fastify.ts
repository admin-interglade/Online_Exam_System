// Type-only imports are erased at runtime, so this file creates no import cycle with app.ts.
import type { AppDependencies } from '../app.js';
import type { Principal } from '../common/security/principal.js';

import 'fastify';

declare module 'fastify' {
  interface FastifyInstance {
    /** Composition root. Modules read their collaborators from here, never from globals. */
    readonly deps: AppDependencies;
  }

  interface FastifyRequest {
    /** Set by `requireAuth`/`requireAccess`. `null` on routes that don't authenticate. */
    principal: Principal | null;
  }
}

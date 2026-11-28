import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';

/**
 * A feature module's public surface. A module is registered by adding it to `appModules`
 * in `modules/index.ts`. Nothing else in the foundation changes.
 */
export interface AppModule {
  /** kebab-case module name, e.g. `schools`. */
  readonly name: string;
  /** Route prefix under `/api/v1`, e.g. `/schools`. */
  readonly prefix: `/${string}`;
  readonly routes: FastifyPluginAsyncZod;
}

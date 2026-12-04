import type { AppDependencies } from '../app.js';
import type { ApiRouter } from '../common/http/api-router.js';
import type { BackgroundJob } from '../common/jobs/polling-worker.js';

/**
 * A feature module's public surface. A module is registered by adding it to `appModules`
 * in `modules/index.ts`. Nothing else in the foundation changes.
 */
export interface AppModule {
  /** kebab-case module name, e.g. `schools`. */
  readonly name: string;
  /** Route prefix under `/api/v1`, e.g. `/schools`. */
  readonly prefix: `/${string}`;
  /** Declares the module's routes on a router already mounted at its prefix. */
  readonly routes: (api: ApiRouter, deps: AppDependencies) => void;
  /**
   * Background jobs the module processes (optional). `server.ts` polls them when
   * `JOBS_ENABLED` is true; tests call `runOnce()` themselves.
   */
  readonly jobs?: (deps: AppDependencies) => readonly BackgroundJob[];
}

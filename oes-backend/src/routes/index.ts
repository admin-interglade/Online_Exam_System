import type { AppDependencies } from '../app.js';
import type { ApiRouter } from '../common/http/api-router.js';
import type { AppConfig } from '../config/index.js';
import { appModules } from '../modules/index.js';

import { devOutboxRoutes } from './dev-outbox.routes.js';
import { devPaymentRoutes } from './dev-payments.routes.js';
import { healthRoutes } from './health.routes.js';

export const API_VERSION = 'v1';

/**
 * Route registration. Business endpoints live under `<API_PREFIX>/v1/<module-prefix>`, e.g.
 * `/api/v1/schools`. A breaking change ships as `/api/v2` next to v1, never in place.
 */
export function registerRoutes(api: ApiRouter, config: AppConfig, deps: AppDependencies): void {
  healthRoutes(api, deps);
  if (config.env === 'local') {
    devOutboxRoutes(api, deps);
    devPaymentRoutes(api, deps);
  }

  api.mount(`${config.server.apiPrefix}/${API_VERSION}` as `/${string}`, (v1) => {
    for (const module of appModules) {
      v1.mount(module.prefix, (moduleApi) => {
        module.routes(moduleApi, deps);
      });
    }
  });
}

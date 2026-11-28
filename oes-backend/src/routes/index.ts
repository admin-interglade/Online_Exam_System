import type { FastifyInstance } from 'fastify';

import type { AppConfig } from '../config/index.js';
import { appModules } from '../modules/index.js';

import { healthRoutes } from './health.routes.js';

export const API_VERSION = 'v1';

/**
 * Route registration. Business endpoints live under `<API_PREFIX>/v1/<module-prefix>`, e.g.
 * `/api/v1/schools`. A breaking change ships as `/api/v2` next to v1, never in place.
 */
export async function registerRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  await app.register(healthRoutes);

  await app.register(
    async (api) => {
      for (const module of appModules) {
        await api.register(module.routes, { prefix: module.prefix });
      }
    },
    { prefix: `${config.server.apiPrefix}/${API_VERSION}` },
  );
}

import type { AppModule } from '../module.types.js';

import { connectivityController } from './connectivity.controller.js';

/**
 * Connectivity probes for the pre-exam system check: `/api/v1/system/health/connectivity` and
 * `/payload`. Public and tiny; see docs/exam-instructions-api.md.
 */
export const connectivityModule: AppModule = {
  name: 'connectivity',
  prefix: '/system/health/connectivity',
  routes: connectivityController,
};

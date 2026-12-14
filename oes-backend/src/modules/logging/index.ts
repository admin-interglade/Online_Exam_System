import type { AppModule } from '../module.types.js';

import { clientLogsController, logLevelController } from './logging.controller.js';

/** `/api/v1/admin/system/log-level`: runtime log level (docs/structured-logging-api.md). */
export const logLevelModule: AppModule = {
  name: 'log-level',
  prefix: '/admin/system/log-level',
  routes: logLevelController,
};

/** `/api/v1/client-logs`: browser log entries. */
export const clientLogsModule: AppModule = {
  name: 'client-logs',
  prefix: '/client-logs',
  routes: clientLogsController,
};

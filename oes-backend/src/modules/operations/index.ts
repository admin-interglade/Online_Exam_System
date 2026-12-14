import type { AppModule } from '../module.types.js';

import {
  operationsAdminController,
  operationsContext,
  operationsWebhookController,
} from './operations.controller.js';

/** How often the exam-window scheduler looks at the exams (the state itself is derived from the clock). */
const WINDOW_SYNC_INTERVAL_MS = 60_000;

/**
 * Alerting, incidents, maintenance, thresholds, exam-window monitoring and readiness
 * (docs/alerting-operations-api.md): `/api/v1/admin/operations`. Its job keeps the exam windows
 * in step with the published exams and starts the readiness checklist when one begins.
 */
export const operationsModule: AppModule = {
  name: 'operations',
  prefix: '/admin/operations',
  routes: operationsAdminController,
  jobs: (deps) => {
    if (!deps.config.operations.examWindow.enabled) return [];
    const { windows } = operationsContext(deps);
    let nextAt = 0;
    return [
      {
        name: 'operations-exam-windows',
        runOnce: async () => {
          if (Date.now() < nextAt) return false;
          nextAt = Date.now() + WINDOW_SYNC_INTERVAL_MS;
          await windows.sync();
          return false;
        },
      },
    ];
  },
};

/** `POST /api/v1/operations/alertmanager-webhook`: Alertmanager's delivery (bearer secret). */
export const operationsWebhookModule: AppModule = {
  name: 'operations-webhook',
  prefix: '/operations/alertmanager-webhook',
  routes: operationsWebhookController,
};

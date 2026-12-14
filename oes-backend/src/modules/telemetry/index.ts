import type { AppModule } from '../module.types.js';

import { clientTelemetryController } from './telemetry.controller.js';

/** `/api/v1/client-telemetry`: aggregated browser metrics (docs/apm-tracing-metrics-api.md). */
export const clientTelemetryModule: AppModule = {
  name: 'client-telemetry',
  prefix: '/client-telemetry',
  routes: clientTelemetryController,
};

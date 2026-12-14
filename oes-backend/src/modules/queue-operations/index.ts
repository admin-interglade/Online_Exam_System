import type { AppModule } from '../module.types.js';

import { queueOperationsController } from './queue-operations.controller.js';

/**
 * Queue operations (docs/message-queue.md): queue health and dead letters for Organization Admins.
 * The queue infrastructure itself is in `src/queue/`; this module only exposes it over HTTP.
 */
export const queueOperationsModule: AppModule = {
  name: 'queue-operations',
  prefix: '/admin/queues',
  routes: queueOperationsController,
};

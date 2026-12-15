import type { AppModule } from '../module.types.js';

import { adminSupportController } from './admin-support.controller.js';

/** Admin support lookup (docs/admin-support-api.md): `/api/v1/admin/support`. */
export const adminSupportModule: AppModule = {
  name: 'admin-support',
  prefix: '/admin/support',
  routes: adminSupportController,
};

import type { AppModule } from '../module.types.js';

import { publicSiteController } from './public-site.controller.js';

/** Public website API (Visitor access): `/api/v1/public/*`. */
export const publicSiteModule: AppModule = {
  name: 'public-site',
  prefix: '/public',
  routes: publicSiteController,
};

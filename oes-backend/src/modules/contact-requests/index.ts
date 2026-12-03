import type { AppModule } from '../module.types.js';

import {
  contactRequestsAdminController,
  contactRequestsPublicController,
} from './contact-requests.controller.js';

/** Public enquiry submission: `/api/v1/contact-requests`. */
export const contactRequestsModule: AppModule = {
  name: 'contact-requests',
  prefix: '/contact-requests',
  routes: contactRequestsPublicController,
};

/** Admin follow-up of enquiries: `/api/v1/admin/contact-requests`. */
export const contactRequestsAdminModule: AppModule = {
  name: 'contact-requests-admin',
  prefix: '/admin/contact-requests',
  routes: contactRequestsAdminController,
};

export { formatReference } from './contact-requests.service.js';

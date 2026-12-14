import type { AppModule } from '../module.types.js';

import { engagementSweep } from './engagement.wiring.js';
import { engagementAdminController } from './engagement-admin.controller.js';
import { engagementMetricsController } from './engagement-metrics.controller.js';
import { engagementStudentController } from './engagement-student.controller.js';

import './engagement.tables.js';

/**
 * Engagement campaigns and reminders for students who have not qualified
 * (docs/engagement-campaigns-api.md). Targeting, scheduling, cooldown, tracking and analytics sit
 * here; delivery is the existing email, SMS and in-app queues. Three jobs: the campaign sweep, the
 * status sync and the metrics refresh (all off when `ENGAGEMENT_WORKER_ENABLED=false`).
 */
export const engagementCampaignsModule: AppModule = {
  name: 'engagement-campaigns',
  prefix: '/admin/engagement-campaigns',
  routes: engagementAdminController,
  jobs: (deps) => (deps.config.engagement.workerEnabled ? engagementSweep(deps).jobs() : []),
};

/** `/api/v1/admin/engagement/metrics`: counts and rates, no personal data. */
export const engagementMetricsModule: AppModule = {
  name: 'engagement-metrics',
  prefix: '/admin/engagement',
  routes: engagementMetricsController,
};

/** The student's notifications, events, communication preferences and re-attempt reminders. */
export const engagementStudentModule: AppModule = {
  name: 'engagement-student',
  prefix: '/student',
  routes: engagementStudentController,
};

export { EngagementPermissions } from './engagement.wiring.js';

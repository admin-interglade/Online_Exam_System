import type { AppModule } from '../module.types.js';

import {
  broadcastProcessor,
  broadcastsController,
  examReminders,
  examRemindersController,
} from './broadcasts.controller.js';

import './broadcasts.tables.js';

/**
 * Broadcast announcements (docs/broadcasts-api.md). Owns `broadcasts` and
 * `broadcast_recipients`, and runs the job that sends immediate and scheduled broadcasts through
 * the email, SMS and in-app notification services.
 */
export const broadcastsModule: AppModule = {
  name: 'broadcasts',
  prefix: '/admin/broadcasts',
  routes: broadcastsController,
  jobs: (deps) => [broadcastProcessor(deps).job()],
};

/** Automatic exam reminders: the settings and the job that sends them. */
export const examRemindersModule: AppModule = {
  name: 'exam-reminders',
  prefix: '/admin/exam-reminders',
  routes: examRemindersController,
  jobs: (deps) => [examReminders(deps).job()],
};

export { BroadcastProcessor } from './broadcast-processor.js';
export { BroadcastsPermissions } from './broadcasts.permissions.js';
export { ExamRemindersService } from './exam-reminders.js';

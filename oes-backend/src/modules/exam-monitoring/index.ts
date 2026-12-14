import type { AppModule } from '../module.types.js';

import {
  examMonitoringController,
  examMonitoringReviewController,
} from './exam-monitoring.controller.js';
import { purgeExpiredMonitoringEvidence } from './exam-monitoring.service.js';

/** How often the retention job looks for expired snapshot images and events. */
const RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Webcam and audio monitoring (docs/exam-monitoring-api.md): students upload snapshots of their
 * running attempt under `/api/v1/student/exam-attempts`; the server analyzes them and records
 * detections as proctoring events. Its job deletes images and events past retention.
 */
export const examMonitoringModule: AppModule = {
  name: 'exam-monitoring',
  prefix: '/student/exam-attempts',
  routes: examMonitoringController,
  jobs: (deps) => {
    let nextRunAt = 0;
    return [
      {
        name: 'proctoring-retention',
        runOnce: async () => {
          if (Date.now() < nextRunAt) return false;
          const result = await purgeExpiredMonitoringEvidence(
            { db: deps.db, storage: deps.integrations.storage },
            new Date(),
          );
          if (!result.more) nextRunAt = Date.now() + RETENTION_SWEEP_INTERVAL_MS;
          return result.more;
        },
      },
    ];
  },
};

/** Reviewer access to the evidence: `/api/v1/proctor/exam-attempts`. */
export const examMonitoringReviewModule: AppModule = {
  name: 'exam-monitoring-review',
  prefix: '/proctor/exam-attempts',
  routes: examMonitoringReviewController,
};

export { purgeExpiredMonitoringEvidence } from './exam-monitoring.service.js';

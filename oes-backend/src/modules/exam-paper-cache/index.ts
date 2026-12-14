import type { AppModule } from '../module.types.js';

import { examPaperCacheController, examPaperCacheService } from './exam-paper-cache.controller.js';

/** How often the worker looks for exams entering the pre-warm window. */
const SCHEDULE_INTERVAL_MS = 30_000;

/**
 * Exam paper pre-warming and cache readiness (docs/caching.md): `/api/v1/admin/exam-cache`.
 * Its background job prepares every paper of an exam before it starts (PostgreSQL first, then
 * Redis), verifies the cache, and alerts when the exam is not READY.
 */
export const examPaperCacheModule: AppModule = {
  name: 'exam-paper-cache',
  prefix: '/admin/exam-cache',
  routes: examPaperCacheController,
  jobs: (deps) => {
    if (!deps.config.cache.prewarm.enabled) return [];
    const service = examPaperCacheService(deps);
    let nextScheduleAt = 0;
    return [
      {
        name: 'exam-paper-prewarm',
        runOnce: async () => {
          if (Date.now() >= nextScheduleAt) {
            nextScheduleAt = Date.now() + SCHEDULE_INTERVAL_MS;
            await service.schedule();
          }
          return service.runOnce();
        },
      },
    ];
  },
};

export { ExamPaperCacheService } from './exam-paper-cache.service.js';

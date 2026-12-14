import type { AppModule } from '../module.types.js';

import { examProctorController, examRunnerController } from './exam-runner.controller.js';
import { processExpiredExamAttempts } from './exam-submission.js';

/** How often the timeout worker looks for attempts past their deadline. */
const EXPIRY_SWEEP_INTERVAL_MS = 30_000;

/**
 * Taking the exam (docs/exam-runner-api.md): `/api/v1/student/exam-attempts`. Reads the snapshot
 * of questions the start of an attempt composed and owns answers, navigation, proctor events
 * and the final submission (docs/exam-submission-api.md) with its evaluation and receipt. Its
 * background job finalizes attempts whose deadline passed, whether or not the browser is open.
 */
export const examRunnerModule: AppModule = {
  name: 'exam-runner',
  prefix: '/student/exam-attempts',
  routes: examRunnerController,
  jobs: (deps) => {
    let nextRunAt = 0;
    return [
      {
        name: 'exam-attempt-expiry',
        // The polling worker calls this every few seconds; the sweep itself runs every 30 s, and
        // keeps going while full batches are found.
        runOnce: async () => {
          if (Date.now() < nextRunAt) return false;
          const result = await processExpiredExamAttempts({
            db: deps.db,
            audit: deps.audit,
            timeZone: deps.config.publicSite.timeZone,
            logger: deps.logger.child({ component: 'exam-attempt-expiry' }),
          });
          if (!result.more) nextRunAt = Date.now() + EXPIRY_SWEEP_INTERVAL_MS;
          return result.more;
        },
      },
    ];
  },
};

/** Forced submission of a running attempt: `/api/v1/proctor/exam-attempts`. */
export const examProctorModule: AppModule = {
  name: 'exam-proctor',
  prefix: '/proctor/exam-attempts',
  routes: examProctorController,
};

<<<<<<< Updated upstream
export { createSnapshot, paperCacheKey, type PaperRef, type StoredSnapshot } from './exam-paper.js';
export { composeAttemptPaper, type ComposedQuestion } from './exam-runner.composer.js';
export { finalizeExamAttempt, processExpiredExamAttempts } from './exam-submission.js';
=======
export { examRunnerService, sessionOf } from './exam-runner.controller.js';
export { type AttemptRow } from './exam-runner.repository.js';
export {
  DETECTION_EVENT_TYPES,
  type DetectionEventType,
  isViolation,
  PROCTOR_EVENT_TYPES,
  type RecordedEventType,
  SERVER_EVENT_TYPES,
  VIOLATION_TYPES,
} from './exam-runner.rules.js';
export { ExamRunnerService } from './exam-runner.service.js';
export { finalizeExamAttempt, processExpiredExamAttempts, recordAudit } from './exam-submission.js';
export {
  attemptViolationCount,
  lockRunningAttempt,
  proctoringRetention,
  type RecordableEvent,
  recordAttemptEvents,
  type RecordedEvents,
} from './proctor-recording.js';
export {
  effectiveRules,
  type RulesSource,
  standingOf,
  violationTypesOf,
  weightOf,
} from './rule-engine.js';
>>>>>>> Stashed changes

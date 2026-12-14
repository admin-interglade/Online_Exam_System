import type { AppModule } from '../module.types.js';

import {
  examEvaluationAdminController,
  examEvaluationService,
  examEvaluationStudentController,
} from './exam-evaluation.controller.js';

/** How often the sweep (stuck jobs, queued/automatic rankings) runs. */
const SWEEP_INTERVAL_MS = 60_000;

/**
 * Exam evaluation (docs/exam-evaluation-api.md): the admin side of `/api/v1/admin/exams/:examId`
 * (status, ranking, publication, re-evaluation). Its background jobs evaluate the queue of
 * submitted attempts and calculate the rankings; the student's result is served next to the
 * other student attempt routes.
 */
export const examEvaluationModule: AppModule = {
  name: 'exam-evaluation',
  prefix: '/admin/exams',
  routes: examEvaluationAdminController,
  jobs: (deps) => {
    if (!deps.config.evaluation.workerEnabled) return [];
    const service = examEvaluationService(deps);
    const { concurrency, batchSize } = deps.config.evaluation;
    let nextSweepAt = 0;
    return [
      {
        name: 'exam-evaluation-worker',
        queue: { name: 'exam.evaluation', source: 'exam_evaluation_jobs' },
        // Drains the queue: the poller calls again right away while a full batch was claimed.
        runOnce: async () => {
          const result = await service.processEvaluationBatch({ batchSize, concurrency });
          return result.claimed >= batchSize;
        },
      },
      {
        name: 'exam-evaluation-sweep',
        runOnce: async () => {
          if (Date.now() < nextSweepAt) return false;
          nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
          await service.processExpiredEvaluationJobs();
          await service.processPendingRankings();
          return false;
        },
      },
    ];
  },
};

/** The student's result of an attempt: `/api/v1/student/exam-attempts/:attemptId/result`. */
export const studentExamResultModule: AppModule = {
  name: 'student-exam-result',
  prefix: '/student/exam-attempts',
  routes: examEvaluationStudentController,
};

export { enqueueEvaluationJob, ExamEvaluationService } from './exam-evaluation.service.js';

import type { ExamAttemptsService } from '../modules/exam-attempts/exam-attempts.service.js';
import type { ExamMonitoringService } from '../modules/exam-monitoring/exam-monitoring.service.js';
import type { ExamRunnerService } from '../modules/exam-runner/exam-runner.service.js';

import { errorCodeOf, instrumentService } from './instrument.js';
import { M } from './metric-names.js';
import { getMetrics } from './metrics.js';

/** Proctoring event types that mean the browser lost its connection. */
const DISCONNECT_EVENTS: ReadonlySet<string> = new Set(['NETWORK_DISCONNECTED', 'NETWORK_LOST']);
/** Errors that mean another session took the exam over (counted as an interrupted session). */
const INTERRUPTION_CODES: ReadonlySet<string> = new Set([
  'SESSION_REPLACED',
  'ACTIVE_EXAM_SESSION',
  'SESSION_ACTIVE_ELSEWHERE',
]);

function countProctorEvent(type: unknown): void {
  const metrics = getMetrics();
  const label = typeof type === 'string' ? type : 'OTHER';
  metrics.increment(M.examProctorEvent, { type: label });
  if (DISCONNECT_EVENTS.has(label)) metrics.increment(M.examNetworkDisconnect);
}

/**
 * Exam runner operations (docs/apm-tracing-metrics-api.md, sections 9 to 11): paper retrieval,
 * answer save, answer synchronization, proctor events, resume and submission, each with a span, a
 * latency histogram and an outcome counter. Counters carry enums only (result, event type).
 */
export function instrumentExamRunner(service: ExamRunnerService): ExamRunnerService {
  return instrumentService(service, {
    questions: { span: 'exam.paper.fetch', duration: M.examPaperFetchDuration },
    saveAnswer: {
      span: 'exam.answer.save',
      duration: M.examAnswerSaveDuration,
      after: () => getMetrics().increment(M.examAnswerSave, { result: 'success' }),
      failed: (error) =>
        getMetrics().increment(M.examAnswerSave, {
          result: errorCodeOf(error) === 'STALE_ANSWER_VERSION' ? 'stale' : 'failure',
        }),
    },
    syncAnswers: {
      span: 'exam.answer.sync',
      duration: M.examAnswerSyncDuration,
      after: (result) => {
        const metrics = getMetrics();
        for (const item of result.synced) {
          metrics.increment(M.examAnswerSync, { result: item.status.toLowerCase() });
        }
        if (result.failed.length > 0) {
          metrics.increment(M.examAnswerSyncFailure, undefined, result.failed.length);
          const stale = result.failed.filter((f) => f.code === 'STALE_ANSWER_VERSION').length;
          if (stale > 0) metrics.increment(M.examAnswerSave, { result: 'stale' }, stale);
        }
      },
      failed: () => getMetrics().increment(M.examAnswerSyncFailure),
    },
    resume: {
      span: 'exam.resume',
      after: (result) => {
        if (result.sessionStatus === 'RESUMED') getMetrics().increment(M.examResume);
      },
      failed: (error) => {
        const code = errorCodeOf(error);
        if (INTERRUPTION_CODES.has(code)) {
          getMetrics().increment(M.examSessionsInterrupted, { reason: code.toLowerCase() });
        }
      },
    },
    recordProctorEvent: {
      span: 'exam.proctor.event',
      duration: M.examProctorEventDuration,
      after: (_result, args) => countProctorEvent(args[2].eventType),
    },
    recordProctorEvents: {
      span: 'exam.proctor.events',
      duration: M.examProctorEventDuration,
      after: (_result, args) => {
        for (const event of args[2].events) countProctorEvent(event.eventType);
      },
    },
    submit: { span: 'exam.submit', duration: M.examSubmissionDuration },
    forceSubmit: { span: 'exam.force-submit', duration: M.examSubmissionDuration },
  });
}

/** Exam start: a new attempt counts as a start, a returned running attempt as a resume. */
export function instrumentExamAttempts(service: ExamAttemptsService): ExamAttemptsService {
  return instrumentService(service, {
    start: {
      span: 'exam.start',
      after: (result) => {
        const { level, resumed } = result.attempt;
        getMetrics().increment(resumed ? M.examResume : M.examStart, { level });
      },
    },
  });
}

/** Webcam snapshots: upload and processing (storage, face analysis) of one snapshot. */
export function instrumentExamMonitoring(service: ExamMonitoringService): ExamMonitoringService {
  return instrumentService(service, {
    uploadSnapshot: {
      span: 'exam.snapshot.process',
      duration: M.examSnapshotProcessingDuration,
      after: (result) => {
        const metrics = getMetrics();
        metrics.increment(M.examSnapshotUpload, {
          result: result.created ? 'accepted' : 'duplicate',
        });
        metrics.increment(M.examSnapshotProcessing, { result: 'success' });
      },
      failed: () => {
        const metrics = getMetrics();
        metrics.increment(M.examSnapshotUpload, { result: 'failure' });
        metrics.increment(M.examSnapshotProcessing, { result: 'failure' });
      },
    },
  });
}

import { captureError, getErrorTracker, trackBreadcrumb } from './error-tracker.js';

/**
 * Error reporting for the background workers (queue consumers and pollers), docs/
 * error-tracking-api.md decision 7. It only reports: the acknowledgement, retry and dead-letter
 * handling of the queue is untouched, and nothing here throws.
 *
 * - retry: a breadcrumb and a log line only, so a flapping provider does not create an event per
 *   attempt. A programming error (TypeError, ReferenceError...) is reported at once, because it
 *   will not heal by retrying.
 * - final failure and dead letter: always reported (`dead_letter: true`).
 * - a failed polled job: reported, one event per fingerprint per minute at most.
 */
export type WorkerFailureStage = 'retry' | 'dead_letter' | 'abandoned' | 'job';

export interface WorkerFailure {
  /** `evaluation-worker`, `notifications`, `bulk-student-uploads`... */
  readonly worker: string;
  readonly stage: WorkerFailureStage;
  readonly error: unknown;
  readonly queue?: string | undefined;
  readonly messageId?: string | undefined;
  readonly messageType?: string | undefined;
  readonly jobId?: string | undefined;
  readonly retryCount?: number | undefined;
  /** The error code of the failure classification. */
  readonly code?: string | undefined;
  readonly durationMs?: number | undefined;
}

const PROGRAMMING_ERRORS = [TypeError, ReferenceError, RangeError, SyntaxError];

export function isProgrammingError(error: unknown): boolean {
  return PROGRAMMING_ERRORS.some((type) => error instanceof type);
}

/** The component of a failure, from the worker or queue name. */
export function componentOfWorker(name: string): string {
  if (/notif|email|sms|message/i.test(name)) return 'notification';
  if (/payment/i.test(name)) return 'payment';
  if (/evaluation|report|certificate|proctor|snapshot|bulk|upload/i.test(name)) return 'worker';
  return 'worker';
}

export function reportWorkerFailure(failure: WorkerFailure): string | undefined {
  try {
    const operation =
      failure.stage === 'job' ? `job.${failure.worker}` : `queue.${failure.queue ?? failure.worker}`;
    if (failure.stage === 'retry') {
      trackBreadcrumb('queue', 'message failed, will retry', {
        queue: failure.queue,
        messageType: failure.messageType,
        retryCount: failure.retryCount,
        errorCode: failure.code,
      });
      if (!isProgrammingError(failure.error)) return undefined;
    }
    const deadLetter = failure.stage === 'dead_letter' || failure.stage === 'abandoned';
    return captureError(failure.error, {
      level: 'error',
      component: componentOfWorker(failure.worker),
      operation: deadLetter ? 'queue.dead-letter' : operation,
      worker: failure.worker,
      queue: failure.queue,
      messageId: failure.messageId,
      jobId: failure.jobId,
      retryCount: failure.retryCount,
      errorCode: failure.code,
      durationMs: failure.durationMs,
      deadLetter,
      tags: { stage: failure.stage },
    });
  } catch {
    return undefined;
  }
}

/** For tests and diagnostics. */
export function workerReportingEnabled(): boolean {
  return getErrorTracker().enabled;
}

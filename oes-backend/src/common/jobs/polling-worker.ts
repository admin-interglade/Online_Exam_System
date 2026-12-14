import type { Logger } from 'pino';

import { reportWorkerFailure } from '../../error-tracking/worker-error-handler.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { runWithCorrelation } from '../../observability/request-context.js';
import { withSpan } from '../../observability/tracing.js';
import type { QueueName } from '../../queue/queue.constants.js';

/**
 * A unit of background work a module offers (bulk student uploads, report exports). Jobs live in
 * the module's own table; `runOnce` claims at most one with `FOR UPDATE SKIP LOCKED`, does it, and
 * says whether there was anything to do. Several API instances can poll the same table safely.
 *
 * Tests call `runOnce()` directly; nothing polls inside the test app.
 */
export interface BackgroundJob {
  /** kebab-case, for logs, e.g. `bulk-student-uploads`. */
  readonly name: string;
  /** Processes at most one job. Resolves `true` when a job was found (done or failed). */
  runOnce(): Promise<boolean>;
  /**
   * The queue that wakes this job (docs/message-queue.md). `source` is the job table whose
   * trigger writes a `job.available` outbox event whenever a row becomes ready. In a process that
   * consumes the queue, the job runs as soon as a message arrives and is polled only for recovery
   * (QUEUE_RECOVERY_POLL_INTERVAL_MS); a process that does not consume it leaves it alone.
   */
  readonly queue?: { readonly name: QueueName; readonly source: string };
}

export interface PollingWorkerOptions {
  readonly intervalMs: number;
  readonly logger: Logger;
}

/**
 * Polls one `BackgroundJob`: drains while there is work, then waits `intervalMs`. Errors are
 * logged and never stop the loop. `stop()` waits for the job in progress to finish, so it is
 * safe to call before closing the database pool.
 */
export class PollingWorker {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;

  constructor(
    private readonly job: BackgroundJob,
    private readonly options: PollingWorkerOptions,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.running;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.drain().finally(() => {
        this.running = undefined;
        this.schedule(this.options.intervalMs);
      });
    }, delayMs);
    // Never keeps the process alive on its own.
    this.timer.unref();
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      // One correlation id per run (docs/structured-logging-api.md): everything the job logs,
      // writes to the outbox or audits carries it. A job that knows the id of the operation it
      // continues (a queue message) opens its own, nested, context.
      const outcome = await runWithCorrelation(
        { service: `${this.job.name}-worker`, fields: { operation: `job.${this.job.name}` } },
        async (): Promise<'found' | 'idle' | 'failed'> => {
          const startedAt = performance.now();
          const metrics = getMetrics();
          const worker = this.job.name;
          metrics.gauge(M.workerJobsActive, 1, { worker });
          try {
            const found = await withSpan(
              `job ${worker}`,
              { operation: `job.${worker}`, worker },
              () => this.job.runOnce(),
            );
            metrics.gauge(M.workerHealth, 1, { worker });
            if (found) {
              metrics.increment(M.workerJobs, { worker, result: 'success' });
              metrics.observe(M.workerJobDuration, performance.now() - startedAt, { worker });
            }
            if (found) {
              this.options.logger.info(
                { job: this.job.name, durationMs: Math.round(performance.now() - startedAt) },
                'background job processed work',
              );
            }
            return found ? 'found' : 'idle';
          } catch (error: unknown) {
            metrics.increment(M.workerJobs, { worker, result: 'failure' });
            metrics.gauge(M.workerHealth, 0, { worker });
            metrics.observe(M.workerJobDuration, performance.now() - startedAt, { worker });
            const sentryEventId = reportWorkerFailure({
              worker: this.job.name,
              stage: 'job',
              error,
              queue: this.job.queue?.name,
              code: 'BACKGROUND_JOB_FAILED',
              durationMs: performance.now() - startedAt,
            });
            this.options.logger.error(
              {
                err: error,
                job: this.job.name,
                ...(sentryEventId ? { sentryEventId, errorTracked: true } : {}),
                errorCode: 'BACKGROUND_JOB_FAILED',
                durationMs: Math.round(performance.now() - startedAt),
              },
              'background job failed',
            );
            return 'failed';
          } finally {
            metrics.gauge(M.workerJobsActive, 0, { worker });
          }
        },
      );
      if (outcome !== 'found') return;
    }
  }
}

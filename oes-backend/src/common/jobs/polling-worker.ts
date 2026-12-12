import type { Logger } from 'pino';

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
      let found: boolean;
      try {
        found = await this.job.runOnce();
      } catch (error: unknown) {
        this.options.logger.error({ err: error, job: this.job.name }, 'background job failed');
        return;
      }
      if (!found) return;
    }
  }
}

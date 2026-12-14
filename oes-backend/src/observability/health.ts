import { withTimeout } from '../common/utils/async.js';

/**
 * Health model:
 *   /health/live   process is up and the event loop responds. Never checks dependencies,
 *                  or a database blip would make the orchestrator restart every pod.
 *   /health/ready  instance can serve traffic: all `critical` checks pass and the
 *                  instance is not shutting down. Load balancers route on this.
 */
export interface HealthCheck {
  readonly name: string;
  /** A failing critical check makes the instance not ready (503). */
  readonly critical: boolean;
  readonly timeoutMs?: number;
  check(): Promise<void>;
}

export type HealthStatus = 'ok' | 'degraded' | 'unavailable';

export interface CheckResult {
  readonly name: string;
  readonly status: 'ok' | 'failed';
  readonly durationMs: number;
}

export interface ReadinessReport {
  readonly status: HealthStatus;
  readonly checks: readonly CheckResult[];
}

const DEFAULT_CHECK_TIMEOUT_MS = 2_000;

export class HealthRegistry {
  private readonly checks: HealthCheck[] = [];
  private shuttingDown = false;

  private cached: { at: number; report: ReadinessReport } | undefined;

  /**
   * `cacheMs` (the server uses 5000) keeps probes and scrapers from running every check on every
   * call: the last report is reused for that long. Shutting down always answers at once.
   */
  constructor(
    private readonly onFailure?: (name: string, error: unknown) => void,
    private readonly cacheMs = 0,
  ) {}

  register(check: HealthCheck): void {
    this.checks.push(check);
  }

  markShuttingDown(): void {
    this.shuttingDown = true;
    this.cached = undefined;
  }

  async readiness(): Promise<ReadinessReport> {
    if (this.cacheMs > 0 && this.cached && Date.now() - this.cached.at < this.cacheMs) {
      return this.cached.report;
    }
    const report = await this.evaluate();
    if (this.cacheMs > 0 && !this.shuttingDown) this.cached = { at: Date.now(), report };
    return report;
  }

  private async evaluate(): Promise<ReadinessReport> {
    const results = await Promise.all(
      this.checks.map(async (check): Promise<CheckResult & { critical: boolean }> => {
        const started = performance.now();
        try {
          await withTimeout(
            check.check(),
            check.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS,
            () => new Error(`health check "${check.name}" timed out`),
          );
          return {
            name: check.name,
            status: 'ok',
            durationMs: elapsed(started),
            critical: check.critical,
          };
        } catch (error: unknown) {
          // Details go to logs only. The response carries just pass/fail.
          this.onFailure?.(check.name, error);
          return {
            name: check.name,
            status: 'failed',
            durationMs: elapsed(started),
            critical: check.critical,
          };
        }
      }),
    );

    const criticalFailed = results.some((result) => result.critical && result.status === 'failed');
    const anyFailed = results.some((result) => result.status === 'failed');
    const status: HealthStatus =
      this.shuttingDown || criticalFailed ? 'unavailable' : anyFailed ? 'degraded' : 'ok';
    return { status, checks: results.map(({ critical: _critical, ...result }) => result) };
  }
}

function elapsed(started: number): number {
  return Math.round(performance.now() - started);
}

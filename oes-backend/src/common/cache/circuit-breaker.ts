/**
 * Circuit breaker for the cache (docs/caching.md "Failure handling").
 *
 *   CLOSED     calls go to Redis; consecutive failures are counted.
 *   OPEN       after `failureThreshold` consecutive failures: calls skip Redis for `openMs`.
 *   HALF_OPEN  after `openMs`: one trial call goes through. Success closes, failure re-opens.
 *
 * A request that skips Redis reads the source of truth instead, so an outage costs latency, not
 * availability, and Redis is not hammered with retries while it recovers.
 */
export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  readonly failureThreshold: number;
  readonly openMs: number;
  readonly now?: () => number;
  readonly onStateChange?: (state: BreakerState) => void;
}

export class CircuitBreaker {
  private stateValue: BreakerState = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;

  constructor(private readonly options: CircuitBreakerOptions) {}

  get state(): BreakerState {
    return this.stateValue;
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private transition(state: BreakerState): void {
    if (this.stateValue === state) return;
    this.stateValue = state;
    this.options.onStateChange?.(state);
  }

  /** Whether a call may go to Redis now. In HALF_OPEN only one trial call is admitted. */
  allow(): boolean {
    if (this.stateValue === 'CLOSED') return true;
    if (this.stateValue === 'OPEN') {
      if (this.now() - this.openedAt < this.options.openMs) return false;
      this.transition('HALF_OPEN');
    }
    if (this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  success(): void {
    this.failures = 0;
    this.trialInFlight = false;
    this.transition('CLOSED');
  }

  failure(): void {
    this.trialInFlight = false;
    this.failures += 1;
    if (this.stateValue === 'HALF_OPEN' || this.failures >= this.options.failureThreshold) {
      this.openedAt = this.now();
      this.transition('OPEN');
    }
  }
}

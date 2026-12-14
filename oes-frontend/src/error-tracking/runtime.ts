/**
 * Shared state of the error tracker: whether it is on, and what it dropped (and why), so a flood
 * of errors is visible as a counter instead of a surprise bill.
 */
let enabled = false;
const dropped = new Map<string, number>();

export function setErrorTrackingEnabled(value: boolean): void {
  enabled = value;
}

export function isErrorTrackingEnabled(): boolean {
  return enabled;
}

export function noteDropped(reason: string): void {
  dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
}

export function getDroppedCounts(): Record<string, number> {
  return Object.fromEntries(dropped);
}

export function resetRuntime(): void {
  enabled = false;
  dropped.clear();
}

/** A sliding window rate limiter (events per minute). `now` is injectable for tests. */
export class RateLimiter {
  private readonly stamps: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  allow(): boolean {
    const at = this.now();
    while (this.stamps.length > 0 && at - (this.stamps[0] ?? 0) >= this.windowMs)
      this.stamps.shift();
    if (this.stamps.length >= this.limit) return false;
    this.stamps.push(at);
    return true;
  }
}

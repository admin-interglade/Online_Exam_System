/**
 * Inactivity timing for administrative sessions (ADR 0007). Pure functions so they are tested
 * without timers. The backend enforces the real idle timeout; these only decide when the app
 * warns, keeps the server informed of activity, and signs out.
 */

export type IdlePhase = 'active' | 'warning' | 'timed-out';

export interface IdleTiming {
  idleTimeoutSeconds: number;
  idleWarningSeconds: number;
}

export function idlePhase(
  now: number,
  lastActivityAt: number,
  timing: IdleTiming,
): { phase: IdlePhase; remainingMs: number } {
  const remainingMs = lastActivityAt + timing.idleTimeoutSeconds * 1000 - now;
  if (remainingMs <= 0) return { phase: 'timed-out', remainingMs: 0 };
  if (timing.idleWarningSeconds > 0 && remainingMs <= timing.idleWarningSeconds * 1000) {
    return { phase: 'warning', remainingMs };
  }
  return { phase: 'active', remainingMs };
}

const MIN_KEEP_ALIVE_MS = 60_000;
const MAX_KEEP_ALIVE_MS = 5 * 60_000;

/**
 * How often, while the user is active, the app tells the server so (an activity the server
 * would not otherwise see, such as reading or filling in a long form). A third of the idle
 * timeout, between 1 and 5 minutes, so the server never times out an active user.
 */
export function keepAliveIntervalMs(idleTimeoutSeconds: number): number {
  return Math.min(MAX_KEEP_ALIVE_MS, Math.max(MIN_KEEP_ALIVE_MS, (idleTimeoutSeconds * 1000) / 3));
}

/** "1:05" for 65 seconds; "0:09" for 9. */
export function formatCountdown(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "15 minutes", "1 minute", "90 seconds". */
export function describeDuration(totalSeconds: number): string {
  if (totalSeconds % 60 === 0 && totalSeconds >= 60) {
    const minutes = totalSeconds / 60;
    return `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return `${String(totalSeconds)} ${totalSeconds === 1 ? 'second' : 'seconds'}`;
}

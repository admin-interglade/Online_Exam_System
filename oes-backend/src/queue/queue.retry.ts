import { ZodError } from 'zod';

import { PermanentMessageError, TransientMessageError } from './queue.types.js';

export type FailureKind = 'PERMANENT' | 'TRANSIENT';

export interface ClassifiedFailure {
  readonly kind: FailureKind;
  readonly code: string;
  readonly message: string;
}

/**
 * Permanent: the message itself is wrong (bad envelope, unsupported version, invalid payload,
 * an explicit `PermanentMessageError`). Everything else is treated as transient and retried,
 * because an unknown error (a dropped connection, a timeout) usually is; the attempt limit still
 * sends a message that never succeeds to the dead-letter queue.
 */
export function classifyFailure(error: unknown): ClassifiedFailure {
  if (error instanceof PermanentMessageError) {
    return { kind: 'PERMANENT', code: error.code, message: error.message };
  }
  if (error instanceof ZodError) {
    return {
      kind: 'PERMANENT',
      code: 'INVALID_PAYLOAD',
      message: 'The message failed validation.',
    };
  }
  if (error instanceof TransientMessageError) {
    return { kind: 'TRANSIENT', code: error.code, message: error.message };
  }
  const code =
    error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'HANDLER_ERROR';
  const message = error instanceof Error ? error.message : 'The handler failed.';
  return { kind: 'TRANSIENT', code: code.slice(0, 100), message: message.slice(0, 500) };
}

export interface RetryPolicy {
  /** Deliveries in total, the first included (5 = attempts 1 to 5 of the retry table). */
  readonly maxAttempts: number;
  /** Delay before attempt n+1 is `delaysSeconds[n]`; past the end, the last value. */
  readonly delaysSeconds: readonly number[];
  readonly backoffEnabled: boolean;
}

/** The delay after delivery `attempt` (1-based) failed, or null when it was the last attempt. */
export function nextRetryDelayMs(policy: RetryPolicy, attempt: number): number | null {
  if (attempt >= policy.maxAttempts) return null;
  if (!policy.backoffEnabled || policy.delaysSeconds.length === 0) return 0;
  const index = Math.min(attempt, policy.delaysSeconds.length - 1);
  return (policy.delaysSeconds[index] ?? 0) * 1000;
}

/**
 * Idempotency for inbound webhooks and client `Idempotency-Key` retries.
 *
 * `claim` atomically reserves a key. A second claim of the same key returns `duplicate`, and
 * the caller replies 200 without repeating side effects. Production implementations use a
 * table with a unique constraint on `(scope, key)` and an expiry column, created by the first
 * module that needs it. Claim inside the same transaction as the side effect.
 */
export type ClaimResult = 'claimed' | 'duplicate';

export interface IdempotencyStore {
  claim(scope: string, key: string, ttlSeconds: number): Promise<ClaimResult>;
  /** Releases a claim whose processing failed, so the provider's retry can be processed. */
  release(scope: string, key: string): Promise<void>;
}

/** Single-process implementation for tests and local development. */
export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly claims = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  claim(scope: string, key: string, ttlSeconds: number): Promise<ClaimResult> {
    const id = `${scope}:${key}`;
    const expiresAt = this.claims.get(id);
    if (expiresAt !== undefined && expiresAt > this.now()) return Promise.resolve('duplicate');
    this.claims.set(id, this.now() + ttlSeconds * 1000);
    return Promise.resolve('claimed');
  }

  release(scope: string, key: string): Promise<void> {
    this.claims.delete(`${scope}:${key}`);
    return Promise.resolve();
  }
}

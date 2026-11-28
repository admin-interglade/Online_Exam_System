import { createHmac } from 'node:crypto';

import { safeEqual } from '../../common/security/tokens.js';

/**
 * Webhook verification standard. Every inbound webhook route must:
 *
 * 1. Read the **raw** request body (a scoped content-type parser that keeps the Buffer).
 *    Re-serialized JSON will not match the signature.
 * 2. Verify the signature with the provider's scheme. For generic HMAC providers use
 *    `verifyHmacSignature`, which signs `<timestamp>.<rawBody>`.
 * 3. Reject stale or future timestamps (replay protection, default ±5 minutes).
 * 4. De-duplicate on the provider event ID (`IdempotencyStore`) before side effects.
 * 5. Respond 2xx quickly and do the heavy work asynchronously or idempotently. Providers retry
 *    on timeouts.
 */
export interface HmacVerificationInput {
  readonly secret: string;
  readonly rawBody: Buffer;
  /** Hex-encoded HMAC-SHA256 the provider sent. */
  readonly signature: string | undefined;
  /** Unix seconds the provider sent. */
  readonly timestamp: string | undefined;
  readonly toleranceSeconds?: number;
  readonly now?: Date;
}

export type SignatureVerificationResult =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: 'missing' | 'stale' | 'mismatch' };

export function computeHmacSignature(secret: string, timestamp: string, rawBody: Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export function verifyHmacSignature(input: HmacVerificationInput): SignatureVerificationResult {
  if (!input.signature || !input.timestamp || !/^\d+$/.test(input.timestamp)) {
    return { valid: false, reason: 'missing' };
  }
  const tolerance = input.toleranceSeconds ?? 300;
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - Number(input.timestamp)) > tolerance) {
    return { valid: false, reason: 'stale' };
  }
  const expected = computeHmacSignature(input.secret, input.timestamp, input.rawBody);
  return safeEqual(expected, input.signature.toLowerCase())
    ? { valid: true }
    : { valid: false, reason: 'mismatch' };
}

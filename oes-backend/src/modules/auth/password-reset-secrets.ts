import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

import { generateOpaqueToken, hashToken } from '../../common/security/tokens.js';

import { generateOtp } from './otp.js';

/**
 * Secrets for password recovery.
 *
 * - Email link token: 256 bits from the CSPRNG (base64url, 43 characters). Stored as SHA-256,
 *   which is enough for a value with that much entropy, and looked up by that hash.
 * - SMS code: a short numeric code, so a plain hash could be reversed from a database dump by
 *   trying every code. It is stored as an HMAC with a key derived from COOKIE_SECRET (a
 *   different HKDF label from the OES-34 OTP key), bound to the request id.
 */

/** Shape of a link token: what `generateResetToken` produces. Anything else is rejected early. */
export const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateResetToken(): { token: string; hash: string } {
  const token = generateOpaqueToken(32);
  return { token, hash: hashToken(token) };
}

export function hashResetToken(token: string): string {
  return hashToken(token);
}

export function generateResetCode(length: number): string {
  return generateOtp(length);
}

export interface ResetCodeHasher {
  hash(requestId: string, code: string): string;
  matches(requestId: string, code: string, storedHash: string): boolean;
}

export function createResetCodeHasher(secret: string): ResetCodeHasher {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'oes-password-reset-code-v1', 32));
  const hash = (requestId: string, code: string) =>
    createHmac('sha256', key).update(`${requestId}:${code}`).digest('hex');
  return {
    hash,
    matches(requestId, code, storedHash) {
      const expected = Buffer.from(storedHash, 'hex');
      const actual = Buffer.from(hash(requestId, code), 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
  };
}

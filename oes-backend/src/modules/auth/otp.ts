import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';

import type { ContactType } from './auth.tables.js';

/**
 * generateOtp (OES-34 §2.4): a uniformly random numeric code from Node's CSPRNG
 * (`crypto.randomInt`). Never Math.random, timestamps or sequences.
 */
export function generateOtp(length = 6): string {
  return String(randomInt(0, 10 ** length)).padStart(length, '0');
}

/**
 * Keyed hashing for stored OTPs. A plain SHA-256 of a 6-digit code could be reversed from a
 * database dump by trying all 10^6 codes, so the hash is an HMAC with a server-side key that
 * never reaches the database. The challenge id and contact type are part of the input, so a
 * hash cannot be replayed against another challenge.
 */
export interface OtpHasher {
  hash(verificationId: string, type: ContactType, code: string): string;
  matches(verificationId: string, type: ContactType, code: string, storedHash: string): boolean;
}

/** Derives a dedicated OTP key from `secret` (COOKIE_SECRET), so the two uses never share a key. */
export function createOtpHasher(secret: string): OtpHasher {
  const key = Buffer.from(hkdfSync('sha256', secret, '', 'oes-otp-hash-v1', 32));
  const hash = (verificationId: string, type: ContactType, code: string) =>
    createHmac('sha256', key).update(`${verificationId}:${type}:${code}`).digest('hex');

  return {
    hash,
    matches(verificationId, type, code, storedHash) {
      const expected = Buffer.from(storedHash, 'hex');
      const actual = Buffer.from(hash(verificationId, type, code), 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
  };
}

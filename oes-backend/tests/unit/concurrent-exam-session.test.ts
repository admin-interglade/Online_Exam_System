import { describe, expect, it } from 'vitest';

import { deviceFingerprintOf } from '../../src/modules/exams/index.js';
import {
  concurrentSessionPolicySchema,
  DEFAULT_CONCURRENT_SESSION_POLICY,
  KNOWN_SETTINGS,
} from '../../src/modules/system-settings/index.js';

describe('device fingerprint header', () => {
  const hash = 'ab'.repeat(32);

  it('accepts a SHA-256 hex and lower-cases it', () => {
    expect(deviceFingerprintOf({ 'x-device-fingerprint': hash.toUpperCase() })).toBe(hash);
    expect(deviceFingerprintOf({ 'x-device-fingerprint': [hash] })).toBe(hash);
  });

  it('ignores a missing or malformed value instead of failing the request', () => {
    expect(deviceFingerprintOf({})).toBeNull();
    for (const value of ['', 'abc', `${hash}0`, 'z'.repeat(64), 'Mozilla/5.0 (Windows NT 10.0)']) {
      expect(deviceFingerprintOf({ 'x-device-fingerprint': value }), value).toBeNull();
    }
  });
});

describe('concurrent session policy setting', () => {
  it('defaults to blocking the newcomer and is a known organization setting', () => {
    expect(DEFAULT_CONCURRENT_SESSION_POLICY).toBe('BLOCK_NEW');
    const schema = KNOWN_SETTINGS.get('exams.concurrent-session-policy');
    expect(schema?.safeParse('TERMINATE_PREVIOUS').success).toBe(true);
    expect(schema?.safeParse('ALLOW_BOTH').success).toBe(false);
    expect(concurrentSessionPolicySchema.options).toEqual(['BLOCK_NEW', 'TERMINATE_PREVIOUS']);
  });
});

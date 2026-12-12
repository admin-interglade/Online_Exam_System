import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEVICE_FINGERPRINT_HEADER,
  deviceFingerprint,
  fingerprintSource,
  installDeviceFingerprintInterceptor,
  resetDeviceFingerprint,
} from './device-fingerprint-interceptor';

function clientRecording(seen: InternalAxiosRequestConfig[]) {
  const adapter: AxiosAdapter = (config) => {
    seen.push(config);
    return Promise.resolve({ data: {}, status: 200, statusText: 'OK', headers: {}, config });
  };
  const client = axios.create({ adapter });
  installDeviceFingerprintInterceptor(client);
  return client;
}

describe('device fingerprint', () => {
  afterEach(resetDeviceFingerprint);

  it('is a lower-case SHA-256 hex, stable within a page load', async () => {
    const first = await deviceFingerprint();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await deviceFingerprint()).toBe(first);
  });

  it('is built from coarse attributes only, never cookies, storage or form data', () => {
    const source = fingerprintSource();
    expect(source.split('|')).toHaveLength(5);
    expect(source).not.toMatch(/cookie|token|password/i);
  });

  it('is sent on sign-in, exam start and exam-runner calls only', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    const client = clientRecording(seen);
    const urls = [
      '/auth/login',
      '/student/exams/e-1/start',
      '/student/exam-attempts/a-1/resume',
      '/student/exam-attempts/a-1/answers/sync?x=1',
      '/student/exams',
      '/student/exams/e-1/eligibility',
      '/auth/me',
    ];
    for (const url of urls) await client.get(url);
    const withHeader = seen.filter((config) => config.headers.has(DEVICE_FINGERPRINT_HEADER));
    expect(withHeader.map((config) => config.url)).toEqual([
      '/auth/login',
      '/student/exams/e-1/start',
      '/student/exam-attempts/a-1/resume',
      '/student/exam-attempts/a-1/answers/sync?x=1',
    ]);
    expect(String(withHeader[0]?.headers.get(DEVICE_FINGERPRINT_HEADER))).toMatch(/^[0-9a-f]{64}$/);
  });
});

import { type AxiosInstance } from 'axios';

/**
 * The device fingerprint of the one-active-exam-session policy (backend
 * docs/exam-single-session-api.md): a SHA-256 hex of a few non-sensitive browser attributes. The
 * server stores it as evidence with the sign-in, the attempt and any proctoring incident; it
 * never authorizes anything. Raw attribute values never leave the browser.
 */
export const DEVICE_FINGERPRINT_HEADER = 'X-Device-Fingerprint';

/** The requests that carry it: sign-in, starting an exam and every exam-runner call. */
const FINGERPRINTED = [
  /\/auth\/login$/,
  /\/student\/exam-attempts(\/|$)/,
  /\/student\/exams\/[^/]+\/start$/,
];

export function fingerprintSource(): string {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  const screenInfo = typeof screen === 'undefined' ? undefined : screen;
  let timeZone = '';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // An unknown time zone only makes the fingerprint less specific.
  }
  return [
    nav?.userAgent ?? '',
    nav?.language ?? '',
    String(nav?.hardwareConcurrency ?? ''),
    screenInfo
      ? `${String(screenInfo.width)}x${String(screenInfo.height)}x${String(screenInfo.colorDepth)}`
      : '',
    timeZone,
  ].join('|');
}

async function sha256Hex(text: string): Promise<string | null> {
  const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

let cached: Promise<string | null> | undefined;

/** The fingerprint of this browser (computed once per page load); null when it cannot be built. */
export function deviceFingerprint(): Promise<string | null> {
  cached ??= sha256Hex(fingerprintSource()).catch(() => null);
  return cached;
}

/** For tests: forget the computed value. */
export function resetDeviceFingerprint(): void {
  cached = undefined;
}

/**
 * Adds `X-Device-Fingerprint` to sign-in, exam start and exam-runner requests.
 *
 * @returns a function that removes the interceptor (used by tests and HMR).
 */
export function installDeviceFingerprintInterceptor(client: AxiosInstance): () => void {
  const id = client.interceptors.request.use(async (config) => {
    const url = config.url ?? '';
    if (FINGERPRINTED.some((pattern) => pattern.test(url.split('?')[0] ?? url))) {
      const value = await deviceFingerprint();
      if (value) config.headers.set(DEVICE_FINGERPRINT_HEADER, value);
    }
    return config;
  });
  return () => {
    client.interceptors.request.eject(id);
  };
}

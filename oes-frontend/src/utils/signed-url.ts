import { safeHttpsUrl } from './safe-url';

/**
 * A short-lived URL from the backend (a signed file URL) may only be opened when it is `https:`.
 * In development the local mock storage serves plain `http:`, which `allowHttp` lets through.
 * Anything else (`javascript:`, `data:`, relative paths, credentials in the URL) returns null.
 */
export function openableUrl(value: string | null | undefined, allowHttp = false): string | null {
  const secure = safeHttpsUrl(value);
  if (secure !== null || !allowHttp || typeof value !== 'string') return secure;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' && url.username === '' && url.password === '' ? url.href : null;
  } catch {
    return null;
  }
}

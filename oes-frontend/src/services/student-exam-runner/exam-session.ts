/**
 * The exam session id of this browser tab (docs/exam-recovery-api.md). It lives in
 * `sessionStorage`, so a refresh keeps it and a new tab or browser gets a new one. It is not a
 * secret and not an authentication token: it only tells the server which window is talking.
 */
export const EXAM_SESSION_HEADER = 'X-Exam-Session-Id';

const KEY_PREFIX = 'oes.exam-session.';
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined') crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

/** The id of this tab's session for an attempt, created on first use. */
export function examSessionId(attemptId: string): string {
  const key = KEY_PREFIX + attemptId;
  const existing = read(key);
  if (existing && ID_PATTERN.test(existing)) return existing;
  const created = randomId();
  write(key, created);
  return created;
}

/** Forgets the session id (the attempt is over). */
export function forgetExamSession(attemptId: string): void {
  const key = KEY_PREFIX + attemptId;
  memory.delete(key);
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing to forget.
  }
}

/** The request options that identify this tab's session. */
export function sessionOptions(attemptId: string): { headers: Record<string, string> } {
  return { headers: { [EXAM_SESSION_HEADER]: examSessionId(attemptId) } };
}

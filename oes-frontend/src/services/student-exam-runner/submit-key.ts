/**
 * The idempotency key of one submit action (docs/exam-submission-api.md). It is created when the
 * student confirms the submit (or the timer reaches zero) and kept in `sessionStorage` until the
 * server has answered, so a retry after a lost response, a refresh or a double click sends the
 * same key and can never create a second submission. It is not a secret and not a credential.
 */
const KEY_PREFIX = 'oes.exam-submit-key.';
const KEY_PATTERN = /^[A-Za-z0-9_:.-]{8,100}$/;

const memory = new Map<string, string>();

function randomPart(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined') crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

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

/** The key of the submit in progress for an attempt: the same one until it is forgotten. */
export function submitIdempotencyKey(attemptId: string): string {
  const key = KEY_PREFIX + attemptId;
  const existing = read(key);
  if (existing && KEY_PATTERN.test(existing)) return existing;
  const created = `SUB-${attemptId}-${randomPart()}`.slice(0, 100);
  write(key, created);
  return created;
}

/** The server answered: the next submit action (if any) starts a new key. */
export function forgetSubmitKey(attemptId: string): void {
  const key = KEY_PREFIX + attemptId;
  memory.delete(key);
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing to forget.
  }
}

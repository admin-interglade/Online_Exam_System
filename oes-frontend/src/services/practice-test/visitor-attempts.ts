/**
 * A visitor (no account) proves they own a practice attempt with a secret the backend returns
 * once, when the attempt is created. It is kept in this browser tab's sessionStorage, so the
 * attempt can be resumed after a reload but never survives closing the tab, and is sent only
 * to the attempt's own endpoints as `X-Practice-Token`. It is never put in a URL.
 */
const STORAGE_KEY = 'oes.practice-visitor-attempts';

/** Header the backend reads the secret from (oes-backend docs/practice-tests-api.md). */
export const VISITOR_TOKEN_HEADER = 'X-Practice-Token';

/** At most this many attempts are remembered: the oldest are forgotten first. */
const MAX_REMEMBERED = 20;

type Store = Record<string, string>;

function read(): Store {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

function write(store: Store): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage unavailable (private mode, quota): the attempt simply cannot be resumed.
  }
}

export const visitorAttempts = {
  /** The secret of a visitor attempt started in this tab, or null. */
  tokenFor(attemptId: string): string | null {
    return read()[attemptId] ?? null;
  },

  remember(attemptId: string, token: string): void {
    const others = Object.entries(read()).filter(([id]) => id !== attemptId);
    const kept = [...others, [attemptId, token] as [string, string]].slice(-MAX_REMEMBERED);
    write(Object.fromEntries(kept));
  },

  forget(attemptId: string): void {
    write(Object.fromEntries(Object.entries(read()).filter(([id]) => id !== attemptId)));
  },

  clear(): void {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clear.
    }
  },
};

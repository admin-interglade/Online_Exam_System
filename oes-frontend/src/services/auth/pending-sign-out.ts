import { STORAGE_KEYS } from '@/constants/storage-keys';

/**
 * Remembers that a sign-out was not confirmed by the server, so the next app start retries it
 * before restoring any session. Stores a flag only, never a token or personal data.
 */
export const pendingSignOut = {
  isSet(): boolean {
    try {
      return window.localStorage.getItem(STORAGE_KEYS.PENDING_SIGN_OUT) === '1';
    } catch {
      return false;
    }
  },
  set(): void {
    try {
      window.localStorage.setItem(STORAGE_KEYS.PENDING_SIGN_OUT, '1');
    } catch {
      // Storage unavailable (private mode): the server's own expiry still ends the session.
    }
  },
  clear(): void {
    try {
      window.localStorage.removeItem(STORAGE_KEYS.PENDING_SIGN_OUT);
    } catch {
      // Nothing to clear.
    }
  },
};

/**
 * Keys for browser storage. Only non-sensitive UI preferences may be stored.
 * Never store passwords, tokens, or personal data in localStorage/sessionStorage.
 */
export const STORAGE_KEYS = {
  THEME: 'oes.theme',
  SIDEBAR_COLLAPSED: 'oes.sidebarCollapsed',
  /**
   * '1' while a sign-out could not be confirmed by the server (network failure). The app retries
   * the server sign-out before anything else on its next start. A flag only: no token, no data.
   */
  PENDING_SIGN_OUT: 'oes.pendingSignOut',
} as const;

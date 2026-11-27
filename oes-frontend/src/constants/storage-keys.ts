/**
 * Keys for browser storage. Only non-sensitive UI preferences may be stored.
 * Never store passwords, tokens, or personal data in localStorage/sessionStorage.
 */
export const STORAGE_KEYS = {
  THEME: 'oes.theme',
  SIDEBAR_COLLAPSED: 'oes.sidebarCollapsed',
} as const;

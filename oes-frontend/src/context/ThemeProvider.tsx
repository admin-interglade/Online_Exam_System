import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import { STORAGE_KEYS } from '@/constants/storage-keys';
import { useMediaQuery } from '@/hooks/use-media-query';

import { ThemeContext, type ThemeContextValue, type ThemePreference } from './theme-context';

const DEFAULT_PREFERENCE: ThemePreference = 'light';
const PREFERENCES: readonly ThemePreference[] = ['light', 'dark', 'system'];

function readPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEYS.THEME);
    return PREFERENCES.find((value) => value === stored) ?? DEFAULT_PREFERENCE;
  } catch {
    // Storage can be unavailable (privacy mode); use the default theme.
    return DEFAULT_PREFERENCE;
  }
}

/**
 * Applies the theme by setting <html data-theme>. Light is the default; "system" removes the
 * attribute so tokens.css follows prefers-color-scheme. Components never read the theme to
 * pick colors — tokens switch automatically.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const resolvedTheme = preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;

  useEffect(() => {
    const root = document.documentElement;
    if (preference === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', preference);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEYS.THEME, next);
    } catch {
      // Persisting is best-effort; the theme still applies for this session.
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

import { createContext, useContext, useLayoutEffect } from 'react';

/** Headline and supporting line shown in the brand panel beside the sign-in and recovery forms. */
export interface AuthHeroCopy {
  title: string;
  description: string;
}

export const DEFAULT_AUTH_HERO: AuthHeroCopy = {
  title: 'Welcome, mathematician.',
  description: 'Sign in or create your account to start your competition journey.',
};

type SetAuthHero = (copy: AuthHeroCopy | null) => void;

export const AuthHeroContext = createContext<SetAuthHero>(() => undefined);

/**
 * Sets the brand panel copy while the calling page (or step) is shown. Pages own their copy
 * because it changes with the step, not only with the route.
 */
export function useAuthHero(title: string, description: string): void {
  const setHero = useContext(AuthHeroContext);
  useLayoutEffect(() => {
    setHero({ title, description });
    return () => {
      setHero(null);
    };
  }, [setHero, title, description]);
}

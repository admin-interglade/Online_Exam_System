/**
 * Every app path in one place. Use these constants (never string literals) in links,
 * redirects and route definitions. Feature modules add their own paths in their
 * `routes.tsx` under a unique prefix, e.g. `/app/exams`.
 */
export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  APP: '/app',
  DASHBOARD: '/app/dashboard',
  UNAUTHORIZED: '/unauthorized',
  NOT_FOUND: '*',
} as const;

/** Location state passed when redirecting to the login page. */
export interface LoginRedirectState {
  /** Where to return after signing in. */
  from?: string;
  reason?: 'expired' | 'unauthenticated';
}

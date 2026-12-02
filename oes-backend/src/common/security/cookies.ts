/**
 * Names of cookies that authorize requests. The CSRF origin check in middleware/security.ts
 * applies to every state-changing request that carries one of them.
 */

/**
 * Signed, HttpOnly cookie set by `POST /auth/register`. It proves that this browser created the
 * account, so the student can verify contact details before any login exists (OES-34).
 */
export const REGISTRATION_FLOW_COOKIE = 'oes_registration';

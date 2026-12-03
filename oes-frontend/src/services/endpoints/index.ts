/**
 * Endpoint registry. Each domain owns one `<domain>-endpoints.ts` file; register it here.
 * Components and hooks never contain URL strings — they call a service that reads these.
 *
 * Only add endpoints that the backend has confirmed. Unconfirmed ones go in the README's
 * "Pending API contracts" list instead of being guessed.
 */
export { AUTH_ENDPOINTS } from './auth-endpoints';
export { PUBLIC_SITE_ENDPOINTS } from './public-site-endpoints';
export { REGISTRATION_ENDPOINTS } from './registration-endpoints';
export { STUDENT_ENDPOINTS } from './student-endpoints';

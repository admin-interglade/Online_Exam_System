/**
 * Typed, validated access to build-time environment variables. Import `env` from here;
 * never read import.meta.env directly elsewhere, so configuration stays in one place.
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_APP_NAME = 'Online Examination System';

function readRequired(name: keyof ImportMetaEnv): string {
  const value: unknown = import.meta.env[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  }
  return value.trim();
}

function readNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readFlag(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === 'true';
}

export const env = {
  apiBaseUrl: readRequired('VITE_API_BASE_URL').replace(/\/+$/, ''),
  apiTimeoutMs: readNumber(import.meta.env.VITE_API_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  appName: import.meta.env.VITE_APP_NAME ?? DEFAULT_APP_NAME,
  /** Public support address shown on the public site; omitted from the UI when unset. */
  contactEmail: import.meta.env.VITE_CONTACT_EMAIL?.trim() || undefined,
  /**
   * Serves clearly labelled SAMPLE exam schedules and eligibility answers on the public site
   * while those backend endpoints are unconfirmed. Ignored for any endpoint that is wired up.
   * Never enable it on a production deployment.
   */
  publicSampleData: readFlag(import.meta.env.VITE_PUBLIC_SAMPLE_DATA),
  isDevelopment: import.meta.env.DEV,
} as const;

/**
 * Typed, validated access to build-time environment variables. Import `env` from here;
 * never read import.meta.env directly elsewhere, so configuration stays in one place.
 */

import { CAPTCHA_PROVIDERS, type CaptchaProvider } from '@/components/captcha/captcha-providers';
import { type PasswordRecoveryMethod } from '@/types/password-recovery';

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

export interface CaptchaConfig {
  provider: CaptchaProvider;
  /** Public site key. The secret key stays on the backend. */
  siteKey: string;
}

/** Both values are needed; a half-configured CAPTCHA is treated as not configured. */
function readCaptcha(): CaptchaConfig | null {
  const name = import.meta.env.VITE_CAPTCHA_PROVIDER?.trim().toLowerCase();
  const siteKey = import.meta.env.VITE_CAPTCHA_SITE_KEY?.trim();
  const provider = CAPTCHA_PROVIDERS.find((candidate) => candidate === name);
  return provider && siteKey ? { provider, siteKey } : null;
}

export interface Msg91WidgetConfig {
  /** Public widget ID and token from the MSG91 OTP widget settings. The AuthKey stays on the backend. */
  widgetId: string;
  tokenAuth: string;
}

/** Both values are needed; otherwise the built-in SMS code is used for the mobile number. */
function readMsg91Widget(): Msg91WidgetConfig | null {
  const widgetId = import.meta.env.VITE_MSG91_WIDGET_ID?.trim();
  const tokenAuth = import.meta.env.VITE_MSG91_TOKEN_AUTH?.trim();
  return widgetId && tokenAuth ? { widgetId, tokenAuth } : null;
}

const RECOVERY_METHODS: readonly PasswordRecoveryMethod[] = ['email', 'mobile'];

/**
 * Recovery methods offered on the Forgot Password page. Must match the backend's
 * AUTH_PASSWORD_RESET_METHODS (the backend refuses any other). Defaults to both.
 */
function readRecoveryMethods(): readonly PasswordRecoveryMethod[] {
  const raw = import.meta.env.VITE_PASSWORD_RECOVERY_METHODS;
  if (!raw?.trim()) return RECOVERY_METHODS;
  const wanted = raw.split(',').map((item) => item.trim().toLowerCase());
  const methods = RECOVERY_METHODS.filter((method) => wanted.includes(method));
  return methods.length > 0 ? methods : RECOVERY_METHODS;
}

/**
 * True only in a development build (`vite` dev server or a development-mode build). A top-level
 * literal constant, so the bundler can fold `if (IS_DEVELOPMENT_BUILD)` and drop dev-only code
 * (and its dynamic imports) from production builds. `env.isDevelopment` holds the same value.
 */
export const IS_DEVELOPMENT_BUILD: boolean = import.meta.env.DEV;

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
  /**
   * CAPTCHA shown on public forms (OES-32). `null` until a provider and site key are set, in
   * which case forms that need a CAPTCHA are not offered at all.
   */
  captcha: readCaptcha(),
  /** MSG91 OTP widget for mobile verification; `null` = the built-in SMS code is used. */
  msg91Widget: readMsg91Widget(),
  /** Password recovery methods offered to users (R3). */
  passwordRecoveryMethods: readRecoveryMethods(),
  isDevelopment: IS_DEVELOPMENT_BUILD,
} as const;

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_API_TIMEOUT_MS?: string;
  readonly VITE_APP_NAME?: string;
  readonly VITE_CONTACT_EMAIL?: string;
  readonly VITE_PUBLIC_SAMPLE_DATA?: string;
  readonly VITE_CAPTCHA_PROVIDER?: string;
  readonly VITE_CAPTCHA_SITE_KEY?: string;
  readonly VITE_MSG91_WIDGET_ID?: string;
  readonly VITE_MSG91_TOKEN_AUTH?: string;
  readonly VITE_PASSWORD_RECOVERY_METHODS?: string;
  readonly VITE_CLIENT_LOG_LEVEL?: string;
  readonly VITE_TELEMETRY_ENABLED?: string;
  readonly VITE_TRACE_SAMPLE_RATIO?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SENTRY_TUNNEL?: string;
  readonly VITE_RELEASE?: string;
  readonly VITE_APP_ENV?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

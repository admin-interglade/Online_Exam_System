import { z } from 'zod';

import { CAPTCHA_PROVIDERS } from '../integrations/captcha/captcha-verifier.js';
import {
  RETENTION_DEFAULT_DAYS,
  RETENTION_MIN_DAYS,
  RETENTION_TABLES,
} from '../modules/log-retention/log-retention.policy.js';
import { isQueueName, isQueuePriority, QUEUE_NAMES } from '../queue/queue.constants.js';

/**
 * Schema for every environment variable the service reads. This file is the single source of
 * truth: add a variable here, map it in `config/index.ts`, and document it in `.env.example`.
 *
 * Values are validated once at startup. The process refuses to start on any violation, so a
 * misconfigured deployment fails fast instead of failing on the first request.
 */

export const APP_ENVIRONMENTS = ['local', 'development', 'staging', 'production', 'test'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

/** Environments that run on shared infrastructure and must use production-grade security. */
export const DEPLOYED_ENVIRONMENTS: ReadonlySet<AppEnvironment> = new Set([
  'staging',
  'production',
]);

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export const DATABASE_SSL_MODES = ['disable', 'require', 'verify-full'] as const;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function int(defaultValue: number, min = 0, max = MAX_SAFE) {
  return z.coerce.number().int().min(min).max(max).default(defaultValue);
}

function flag(defaultValue: boolean) {
  return z.stringbool().default(defaultValue);
}

const csvList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

/** Per-queue overrides (QUEUE_OVERRIDES), e.g. `{"reports":{"concurrency":1,"maxAttempts":3}}`. */
const queueOverrideSchema = z.strictObject({
  concurrency: z.int().min(1).max(64).optional(),
  ackTimeoutSeconds: z.int().min(10).max(43_200).optional(),
  maxAttempts: z.int().min(1).max(20).optional(),
  retryDelaysSeconds: z.array(z.int().min(0).max(43_200)).min(1).max(20).optional(),
  alertDepth: z.int().min(1).optional(),
  alertAgeSeconds: z.int().min(1).optional(),
  alertDeadLetters: z.int().min(1).optional(),
});
export type QueueOverride = z.infer<typeof queueOverrideSchema>;

const queueOverrides = z
  .string()
  .default('{}')
  .transform((value, ctx) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be a JSON object' });
      return z.NEVER;
    }
  })
  .pipe(z.partialRecord(z.enum(QUEUE_NAMES), queueOverrideSchema));

/** Per-table retention days (RETENTION_OVERRIDES); a table must be on the allow-list and not below its floor. */
const retentionOverrides = z
  .string()
  .default('{}')
  .transform((value, ctx) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be a JSON object' });
      return z.NEVER;
    }
  })
  .pipe(z.partialRecord(z.enum(RETENTION_TABLES), z.int().max(3_650)))
  .superRefine((overrides, ctx) => {
    for (const table of RETENTION_TABLES) {
      const days = overrides[table];
      if (days !== undefined && days < RETENTION_MIN_DAYS[table]) {
        ctx.addIssue({
          code: 'custom',
          message: `${table} must be kept at least ${String(RETENTION_MIN_DAYS[table])} days (default ${String(RETENTION_DEFAULT_DAYS[table])})`,
        });
      }
    }
  });

/**
 * Express `trust proxy`: `false`, a hop count, or a comma-separated list of proxy IPs/CIDRs.
 * `true` (trust every hop) is accepted only outside deployed environments because it lets any
 * client spoof its IP through `X-Forwarded-For`, which defeats rate limiting and audit.
 */
const trustProxy = z
  .string()
  .default('false')
  .transform((value): boolean | number | string[] => {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'false') return false;
    if (normalized === 'true') return true;
    if (/^\d+$/.test(normalized)) return Number(normalized);
    return normalized
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  });

const postgresUrl = z
  .string()
  .refine((value) => /^postgres(ql)?:\/\//.test(value), {
    error: 'must be a postgres:// or postgresql:// connection URL',
  })
  .refine((value) => !/[?&]ssl(mode)?=/i.test(value), {
    error: 'must not contain ssl/sslmode parameters; use DATABASE_SSL_MODE instead',
  });

export const envSchema = z
  .object({
    APP_ENV: z.enum(APP_ENVIRONMENTS),
    APP_NAME: z.string().min(1).default('oes-backend'),

    // HTTP server
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: int(8080, 1, 65_535),
    API_PREFIX: z
      .string()
      .regex(/^\/[a-z0-9/-]*[a-z0-9]$/, 'must start with "/" and have no trailing slash')
      .default('/api'),
    TRUST_PROXY: trustProxy,
    REQUIRE_HTTPS: z.stringbool().optional(),
    // true when the frontend is on a different site than the API: cookies become
    // SameSite=None; Secure. Leave false when both are served from one domain.
    COOKIE_CROSS_SITE: z.stringbool().default(false),
    TLS_CERT_FILE: z.string().min(1).optional(),
    TLS_KEY_FILE: z.string().min(1).optional(),
    BODY_LIMIT_BYTES: int(1_048_576, 1_024, 52_428_800),
    REQUEST_TIMEOUT_MS: int(30_000, 1_000, 300_000),
    KEEP_ALIVE_TIMEOUT_MS: int(72_000, 1_000, 600_000),
    SHUTDOWN_GRACE_MS: int(10_000, 1_000, 120_000),

    // Browser-facing security
    CORS_ALLOWED_ORIGINS: csvList,
    RATE_LIMIT_MAX: int(300, 1),
    RATE_LIMIT_WINDOW_MS: int(60_000, 1_000),
    COOKIE_SECRET: z.string().min(32, 'must be at least 32 characters'),
    SESSION_COOKIE_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .default('oes_session'),
    SESSION_TTL_MINUTES: int(480, 5, 1_440),
    SESSION_IDLE_TIMEOUT_MINUTES: int(30, 1, 480),
    // Access and refresh tokens (ADR 0007). The session cookie carries a short-lived access
    // token; the refresh cookie (HttpOnly, SameSite=Strict, sent only to the auth routes)
    // renews it until the session's idle or absolute expiry.
    SESSION_ACCESS_TOKEN_TTL_MINUTES: int(15, 1, 60),
    SESSION_REFRESH_COOKIE_NAME: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .default('oes_refresh'),
    // A refresh token replaced less than this long ago is a concurrent refresh (another tab),
    // not a replay. After it, presenting the old token revokes the session.
    SESSION_REFRESH_REUSE_GRACE_SECONDS: int(30, 0, 300),

    // Database
    DATABASE_URL: postgresUrl,
    DATABASE_SSL_MODE: z.enum(DATABASE_SSL_MODES).default('verify-full'),
    DATABASE_SSL_CA_FILE: z.string().min(1).optional(),
    DATABASE_POOL_MAX: int(10, 1, 200),
    DATABASE_IDLE_TIMEOUT_MS: int(30_000, 1_000),
    DATABASE_CONNECT_TIMEOUT_MS: int(5_000, 500, 60_000),
    DATABASE_STATEMENT_TIMEOUT_MS: int(15_000, 100, 600_000),
    DATABASE_SLOW_QUERY_MS: int(500, 1),
    DATABASE_STARTUP_RETRIES: int(5, 0, 30),
    DATABASE_STARTUP_RETRY_DELAY_MS: int(2_000, 100, 60_000),

    // Observability
    // DEBUG, Info ... are accepted as well (the log lines print the level in upper case).
    LOG_LEVEL: z
      .preprocess(
        (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
        z.enum(LOG_LEVELS),
      )
      .default('info'),
    LOG_PRETTY: flag(false),
    // APM, metrics and tracing (docs/apm-tracing-metrics-api.md).
    // Prometheus metrics at GET /metrics. Default: on outside staging/production, and in staging/
    // production only when METRICS_TOKEN is set (the endpoint is never open). The token is a secret.
    METRICS_ENABLED: z.stringbool().optional(),
    METRICS_TOKEN: z.string().min(32, 'must be at least 32 characters').optional(),
    // Optional extra network restriction: comma list of IPs/CIDRs allowed to scrape.
    METRICS_ALLOWED_CIDRS: csvList,
    // OpenTelemetry tracing, off by default. The SDK itself reads these variables in src/telemetry.ts
    // before the application loads; they are validated here so a typo fails at startup.
    OTEL_ENABLED: flag(false),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
    OTEL_SERVICE_NAME: z.string().min(1).max(100).default('oes-api'),
    // Share of traces kept at the head. Default 0.1 in staging/production, 1 elsewhere.
    OTEL_TRACES_SAMPLER_RATIO: z.coerce.number().min(0).max(1).optional(),
    // Requests slower than this are marked and always exported by the Collector's tail sampling.
    OTEL_SLOW_REQUEST_MS: int(2_000, 100, 600_000),
    // Browser telemetry (POST /client-telemetry) is turned into frontend_* metrics.
    CLIENT_TELEMETRY_ENABLED: flag(true),
    // Alerting and operations (docs/alerting-operations-api.md). The Alertmanager webhook is open only
    // with this shared secret (a bearer token); unset = the endpoint answers 404. The token is a secret.
    ALERT_WEBHOOK_TOKEN: z.string().min(32, 'must be at least 32 characters').optional(),
    // P0/P1 alerts create (or join) an incident record automatically.
    OPS_AUTO_INCIDENTS: flag(true),
    // Alertmanager deliveries accepted per minute per address (it sends a few dozen at most).
    OPS_WEBHOOK_RATE_LIMIT_PER_MINUTE: int(240, 1, 1_000_000),
    // Exam-window monitoring: how long before the start the exam profile turns on, and how long after
    // the end it stays on (the defaults of a window; each window can override them).
    OPS_EXAM_WINDOW_ENABLED: flag(true),
    OPS_EXAM_WINDOW_PREP_MINUTES: int(60, 0, 1_440),
    OPS_EXAM_WINDOW_GRACE_MINUTES: int(30, 0, 1_440),
    // Readiness checks: hostnames whose TLS certificate is checked (comma list) and an optional CDN URL.
    OPS_TLS_HOSTS: csvList,
    OPS_CDN_URL: z.url().optional(),
    // Admin support lookup (docs/admin-support-api.md). The base URLs of the monitoring tools; a link
    // is returned to the support screen only when its base URL is set (https only). Rate limit: lookups
    // per minute per admin account.
    GRAFANA_BASE_URL: z.url().optional(),
    LOGS_BASE_URL: z.url().optional(),
    TRACE_BASE_URL: z.url().optional(),
    SENTRY_BASE_URL: z.url().optional(),
    SUPPORT_RATE_LIMIT_PER_MINUTE: int(60, 1, 10_000),
    // Health probes of a process that does not expose the API port (docs/deployment.md): 0 = off. The
    // port answers only GET /health/live and GET /health/ready.
    WORKER_HEALTH_PORT: int(0, 0, 65_535),
    // Retention of housekeeping tables (docs/log-retention.md). Off by default, and a dry run (count
    // only, delete nothing) until RETENTION_DRY_RUN=false. RETENTION_OVERRIDES: {"login_events":400}.
    RETENTION_ENABLED: flag(false),
    RETENTION_DRY_RUN: flag(true),
    RETENTION_INTERVAL_HOURS: int(6, 1, 168),
    RETENTION_BATCH_SIZE: int(1_000, 100, 10_000),
    RETENTION_RUN_BUDGET_SECONDS: int(20, 1, 300),
    RETENTION_OVERRIDES: retentionOverrides,
    // Error tracking (docs/error-tracking-api.md). Sentry or a compatible server; unset DSN = off.
    // The SDK itself starts in src/telemetry.ts from these variables, before the app loads.
    SENTRY_DSN: z.url().optional(),
    // The deployment's release id, set by CI (YYYY.MM.DD.<run number>); see error-tracking/release.ts.
    RELEASE_VERSION: z
      .string()
      .regex(/^[A-Za-z0-9._+-]{1,64}$/, 'must be 1-64 letters, digits or . _ + -')
      .optional(),
    // Release prefix of this process, e.g. api or evaluation-worker.
    ERROR_TRACKING_SERVICE_NAME: z.string().min(1).max(60).default('api'),
    // Client-side limits so an error storm cannot flood the transport.
    ERROR_TRACKING_MAX_EVENTS_PER_MINUTE: int(30, 1, 10_000),
    ERROR_TRACKING_MAX_PER_FINGERPRINT_PER_MINUTE: int(10, 1, 1_000),
    AUDIT_LOG_ENABLED: flag(true),
    // Where audit events go: `log` (the audit log channel) or `database` (the append-only
    // audit_events table, plus the log channel). Defaults to `database` in staging/production.
    AUDIT_SINK: z.enum(['log', 'database']).optional(),

    // API documentation
    OPENAPI_ENABLED: z.stringbool().optional(),

    // Integrations. Only `mock` exists until live providers are approved.
    INTEGRATIONS_MODE: z.enum(['mock']).default('mock'),
    // MSG91 OTP widget (mobile verification). The AuthKey is a secret: it stays on the server and
    // checks the widget's access token. Unset = the widget endpoint answers 503 and students use
    // the built-in SMS OTP. The widget ID and token for the browser live in the frontend's env.
    MSG91_AUTH_KEY: z.string().min(10).max(200).optional(),
    OUTBOUND_HTTP_TIMEOUT_MS: int(10_000, 100, 120_000),
    OUTBOUND_HTTP_MAX_RETRIES: int(2, 0, 5),

    // Feature flags enabled for the whole deployment (comma-separated keys).
    FEATURE_FLAGS: csvList,

    // Auth module: public student self-registration (OES-33).
    // Organization that self-registered students join. Registration is closed while unset.
    AUTH_REGISTRATION_ORGANIZATION_ID: z.uuid().optional(),
    // Stricter per-IP limit for POST /auth/register (a school lab may share one IP).
    AUTH_REGISTER_RATE_LIMIT_MAX: int(20, 1, 10_000),
    AUTH_REGISTER_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),
    // How long the registration-flow cookie (set by POST /auth/register) stays valid.
    AUTH_REGISTRATION_FLOW_TTL_MINUTES: int(120, 5, 10_080),

    // Auth module: contact verification by OTP (OES-34). Defaults; an organization's
    // `auth.otp` tenant setting overrides them.
    AUTH_OTP_REQUIRED_CHANNELS: z
      .string()
      .default('email,mobile')
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => item.length > 0),
      )
      .pipe(z.array(z.enum(['email', 'mobile'])).min(1)),
    AUTH_OTP_TTL_SECONDS: int(600, 60, 3_600),
    AUTH_OTP_MAX_ATTEMPTS: int(3, 1, 10),
    AUTH_OTP_MAX_RESENDS: int(3, 0, 10),
    AUTH_OTP_RESEND_COOLDOWN_SECONDS: int(60, 0, 3_600),
    // Per-IP limit for each of send-otp, resend-otp and verify-otp.
    AUTH_OTP_RATE_LIMIT_MAX: int(20, 1, 10_000),
    AUTH_OTP_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Auth module: login (OES-35). Standard sessions use SESSION_TTL_MINUTES and
    // SESSION_IDLE_TIMEOUT_MINUTES; "Remember me" sessions use these.
    AUTH_REMEMBER_ME_TTL_MINUTES: int(43_200, 60, 525_600),
    AUTH_REMEMBER_ME_IDLE_TIMEOUT_MINUTES: int(10_080, 5, 525_600),
    // Lockout: this many consecutive failures within the reset window lock the account.
    AUTH_LOCKOUT_MAX_ATTEMPTS: int(5, 1, 100),
    AUTH_LOCKOUT_DURATION_MINUTES: int(15, 1, 10_080),
    AUTH_LOCKOUT_RESET_WINDOW_MINUTES: int(15, 1, 10_080),
    // Per-IP limit for POST /auth/login (schools may share one IP).
    AUTH_LOGIN_RATE_LIMIT_MAX: int(20, 1, 10_000),
    AUTH_LOGIN_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Session policy (ADR 0007). Defaults; an organization's `auth.session-policy` system
    // setting overrides the idle timeout and warning for its administrators.
    // Idle timeout for Portal, School and Organization Admin sessions ("Remember me" included).
    AUTH_ADMIN_IDLE_TIMEOUT_MINUTES: int(15, 1, 480),
    // How long before an idle admin session ends the app warns (0 = no warning).
    AUTH_IDLE_WARNING_SECONDS: int(60, 0, 900),
    // An exam in progress keeps the student's session valid until the attempt's deadline plus
    // this grace (final submission over a slow connection), whatever the idle timeout.
    AUTH_EXAM_SESSION_GRACE_SECONDS: int(120, 0, 1_800),
    // true: changing the password also ends the session that changed it (sign in again).
    // false (default): that session stays signed in with fresh tokens; other sessions end.
    AUTH_PASSWORD_CHANGE_SIGN_OUT_CURRENT: flag(false),

    // Public website (OES-29/30/31/32). The organization whose exams, categories and fee the
    // public site shows; defaults to AUTH_REGISTRATION_ORGANIZATION_ID.
    PUBLIC_SITE_ORGANIZATION_ID: z.uuid().optional(),
    // IANA time zone public schedules are published in and eligibility ages are computed in.
    PUBLIC_SITE_TIME_ZONE: z
      .string()
      .refine(isTimeZone, { error: 'must be an IANA time zone, e.g. Asia/Kolkata' })
      .default('Asia/Kolkata'),
    // Per-IP limit for POST /public/eligibility-check.
    PUBLIC_ELIGIBILITY_RATE_LIMIT_MAX: int(30, 1, 10_000),
    PUBLIC_ELIGIBILITY_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Contact / enquiry form (OES-32).
    CAPTCHA_PROVIDER: z.enum(CAPTCHA_PROVIDERS).default('mock'),
    CAPTCHA_SECRET_KEY: z.string().min(1).optional(),
    // Who is emailed about each new enquiry (comma-separated). Empty = no notification.
    CONTACT_NOTIFY_EMAILS: csvList.pipe(z.array(z.email())),
    // Per-IP limit for POST /contact-requests.
    CONTACT_RATE_LIMIT_MAX: int(5, 1, 10_000),
    CONTACT_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Payments (docs/payments-api.md). `mock` never moves money and is refused in staging and
    // production. With `razorpay`, the key id is the public checkout key; the key secret signs
    // API calls and checkout callbacks; the webhook secret signs webhook deliveries.
    PAYMENTS_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    RAZORPAY_KEY_ID: z.string().min(1).max(100).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).max(200).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(1).max(200).optional(),

    // Auth module: password recovery (R3, R4) and change (R5).
    // Recovery methods offered (comma-separated: email = reset link, mobile = SMS code).
    AUTH_PASSWORD_RESET_METHODS: z
      .string()
      .default('email,mobile')
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => item.length > 0),
      )
      .pipe(z.array(z.enum(['email', 'mobile'])).min(1)),
    // Frontend page that opens from the email link; the token is appended as `?token=`.
    AUTH_PASSWORD_RESET_URL: z.url().default('http://localhost:5173/reset-password'),
    AUTH_PASSWORD_RESET_LINK_TTL_MINUTES: int(30, 5, 1_440),
    AUTH_PASSWORD_RESET_OTP_LENGTH: int(6, 6, 8),
    AUTH_PASSWORD_RESET_OTP_TTL_SECONDS: int(600, 60, 3_600),
    // Wrong codes allowed per issued SMS code; the code is then void.
    AUTH_PASSWORD_RESET_OTP_MAX_ATTEMPTS: int(5, 1, 10),
    // Per account: minimum gap between two reset messages, and at most MAX_REQUESTS messages
    // per window. Requests over either limit get the same generic answer but send nothing.
    AUTH_PASSWORD_RESET_COOLDOWN_SECONDS: int(60, 0, 3_600),
    AUTH_PASSWORD_RESET_MAX_REQUESTS: int(5, 1, 50),
    AUTH_PASSWORD_RESET_WINDOW_MINUTES: int(60, 1, 1_440),
    // Per-IP limit for each of forgot-password, reset-password and change-password.
    AUTH_PASSWORD_RESET_RATE_LIMIT_MAX: int(10, 1, 10_000),
    AUTH_PASSWORD_RESET_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Admin account invitations (school onboarding, ADR 0008). The emailed link is
    // `${AUTH_INVITATION_URL}?token=…`; it works once and expires after the TTL.
    AUTH_INVITATION_URL: z.url().default('http://localhost:5173/accept-invitation'),
    AUTH_INVITATION_TTL_HOURS: int(72, 1, 336),
    // Minimum gap between two sends of one invitation (a failed send can be retried at once).
    AUTH_INVITATION_RESEND_COOLDOWN_SECONDS: int(60, 0, 3_600),
    // Per-IP limit for POST /auth/invitations/accept.
    AUTH_INVITATION_RATE_LIMIT_MAX: int(10, 1, 10_000),
    AUTH_INVITATION_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // School management (ADR 0008).
    SCHOOLS_LOGO_MAX_BYTES: int(1_048_576, 10_240, 5_242_880),
    SCHOOLS_EXPORT_MAX_ROWS: int(10_000, 1, 50_000),

    // Bulk student registration (ADR 0013): file size and data-row limits, how long a validated
    // upload waits for confirmation, and how long original files are kept.
    BULK_UPLOAD_MAX_BYTES: int(5_242_880, 10_240, 20_971_520),
    BULK_UPLOAD_MAX_ROWS: int(5_000, 1, 20_000),
    BULK_UPLOAD_CONFIRM_WITHIN_HOURS: int(72, 1, 720),
    BULK_UPLOAD_RETENTION_DAYS: int(90, 1, 3_650),

    // Email templates and notifications (docs/email-notifications-api.md). Test emails are
    // limited per client IP. A queued email is tried EMAIL_NOTIFICATIONS_MAX_ATTEMPTS times, with
    // a delay that doubles from EMAIL_NOTIFICATIONS_RETRY_BASE_SECONDS. EMAIL_WEBHOOK_SECRET signs
    // the provider's delivery callbacks; the webhook answers 503 while it is unset.
    EMAIL_TEST_RATE_LIMIT_MAX: int(10, 1, 1_000),
    EMAIL_TEST_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000, 86_400_000),
    EMAIL_NOTIFICATIONS_MAX_ATTEMPTS: int(5, 1, 20),
    EMAIL_NOTIFICATIONS_RETRY_BASE_SECONDS: int(60, 1, 3_600),
    EMAIL_WEBHOOK_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
    // Who sends email: `mock` records it in memory (nothing leaves the process); `smtp` sends it
    // through SMTP_HOST with Nodemailer. SMTP_SECURE=true is TLS from the start (port 465);
    // false upgrades with STARTTLS (port 587). EMAIL_FROM is the sender recipients see.
    EMAIL_PROVIDER: z.enum(['mock', 'smtp']).default('mock'),
    SMTP_HOST: z.string().min(1).max(255).optional(),
    SMTP_PORT: int(587, 1, 65_535),
    SMTP_SECURE: flag(false),
    SMTP_USER: z.string().min(1).max(255).optional(),
    SMTP_PASSWORD: z.string().min(1).max(255).optional(),
    EMAIL_FROM: z.string().min(3).max(255).optional(),

    // SMS and WhatsApp notifications (docs/messaging-api.md). A queued message is tried
    // MESSAGING_MAX_ATTEMPTS times with a delay that doubles from MESSAGING_RETRY_BASE_SECONDS.
    // MESSAGING_WEBHOOK_SECRET signs delivery callbacks (503 while unset). SMS_DLT_REQUIRED
    // makes a DLT template ID mandatory before an SMS template is activated (India).
    // WHATSAPP_INTEGRATION_ENABLED says whether this deployment has a WhatsApp provider at all.
    MESSAGING_MAX_ATTEMPTS: int(3, 1, 20),
    MESSAGING_RETRY_BASE_SECONDS: int(30, 1, 3_600),
    MESSAGING_MANUAL_RETRY_LIMIT: int(3, 0, 20),
    MESSAGING_WEBHOOK_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
    SMS_DLT_REQUIRED: flag(true),
    WHATSAPP_INTEGRATION_ENABLED: flag(false),

    // Background jobs (bulk student uploads, report exports). Each API instance polls the job
    // tables; set JOBS_ENABLED=false on instances that must only serve HTTP.
    JOBS_ENABLED: flag(true),
    JOBS_POLL_INTERVAL_MS: int(2_000, 200, 60_000),

    // Exam evaluation (docs/exam-evaluation-api.md): a worker claims queued evaluation jobs with
    // FOR UPDATE SKIP LOCKED, so any number of instances can run it. Concurrency is the number of
    // attempts one instance evaluates in parallel (keep it below the database pool size).
    EVALUATION_WORKER_ENABLED: flag(true),
    EVALUATION_WORKER_CONCURRENCY: int(4, 1, 64),
    EVALUATION_WORKER_BATCH_SIZE: int(25, 1, 500),

    // Study material library (docs/study-materials-api.md). Signed URL lifetime in seconds (60 to
    // 900), the largest document and video upload in bytes (the body is buffered in memory), and
    // the comma list of host suffixes a video link may point to.
    STUDY_MATERIALS_SIGNED_URL_TTL_SECONDS: int(600, 60, 900),
    STUDY_MATERIALS_MAX_FILE_BYTES: int(25 * 1024 * 1024, 1024, 100 * 1024 * 1024),
    STUDY_MATERIALS_MAX_VIDEO_BYTES: int(100 * 1024 * 1024, 1024, 500 * 1024 * 1024),
    STUDY_MATERIALS_VIDEO_PROVIDERS: z
      .string()
      .default('youtube.com,youtu.be,vimeo.com')
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter((item) => item !== ''),
      ),
    // Distributed cache (docs/caching.md, ADR 0023). Redis is a performance layer only:
    // PostgreSQL stays the source of truth, and the app keeps working (slower) without it.
    // Unset REDIS_URL = cache disabled (every read goes to PostgreSQL). Staging and production
    // need rediss:// (TLS) with a password. The URL is a secret: it holds the password.
    REDIS_URL: z
      .string()
      .refine((value) => /^rediss?:\/\//.test(value), {
        error: 'must be a redis:// or rediss:// connection URL',
      })
      .optional(),
    // Cluster mode (ElastiCache cluster mode enabled): REDIS_URL is a seed node.
    REDIS_CLUSTER: flag(false),
    // Prepended to every key, so environments sharing one Redis never read each other's data.
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]+:$/, 'must be lowercase letters, digits or "-" and end with ":"')
      .default('oes:'),
    REDIS_CONNECT_TIMEOUT_MS: int(2_000, 100, 30_000),
    REDIS_COMMAND_TIMEOUT_MS: int(250, 20, 10_000),
    // Consecutive failures that open the circuit breaker, and how long it stays open before a
    // single trial request is let through.
    CACHE_BREAKER_FAILURE_THRESHOLD: int(5, 1, 1_000),
    CACHE_BREAKER_OPEN_MS: int(10_000, 500, 600_000),
    // Spread of random TTL jitter (percent of the TTL) so keys written together expire apart.
    CACHE_TTL_JITTER_PERCENT: int(10, 0, 50),
    // Per-category TTLs in seconds (docs/caching.md "TTL policy").
    CACHE_TTL_EXAM_CONFIG_SECONDS: int(900, 60, 7_200),
    CACHE_TTL_EXAM_PAPER_BUFFER_SECONDS: int(1_800, 300, 86_400),
    CACHE_TTL_LEADERBOARD_SECONDS: int(300, 30, 86_400),
    CACHE_TTL_DASHBOARD_SECONDS: int(120, 30, 900),
    CACHE_TTL_CONFIG_SECONDS: int(300, 30, 3_600),
    // Exam paper pre-warming: how long before an exam starts the worker prepares its papers,
    // how many attempts a failed run gets, and how many papers one transaction writes.
    CACHE_PREWARM_ENABLED: flag(true),
    CACHE_PREWARM_LEAD_MINUTES: int(60, 5, 1_440),
    CACHE_PREWARM_MAX_ATTEMPTS: int(5, 1, 50),
    CACHE_PREWARM_BATCH_SIZE: int(100, 1, 1_000),
    // When set, GET /health/redis needs this value in the X-Internal-Health-Token header.
    // Unset: the endpoint answers only outside staging and production.
    INTERNAL_HEALTH_TOKEN: z.string().min(32, 'must be at least 32 characters').optional(),

    // Message queue (docs/message-queue.md, ADR 0024). Work that must not block a request is
    // recorded in PostgreSQL with an outbox event in the same transaction; a relay publishes the
    // events to the broker and per-queue consumers process them. QUEUE_PROVIDER: postgres (the
    // database itself, default) or sqs (QUEUE_URL = the account's queue URL prefix,
    // https://sqs.<region>.amazonaws.com/<account-id>/; credentials come from the IAM role, never
    // from variables). QUEUE_PREFIX separates environments sharing one account.
    QUEUE_PROVIDER: z.enum(['postgres', 'sqs']).default('postgres'),
    QUEUE_URL: z.url().optional(),
    QUEUE_REGION: z
      .string()
      .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region, e.g. ap-south-1')
      .optional(),
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/, 'must be lowercase letters, digits or "-"')
      .default('oes'),
    // Deliveries in total, the first included (5 = the five rows of the retry table), and whether
    // retries wait 0 s, 5 s, 30 s, 2 min, 10 min (true) or are immediate (false).
    QUEUE_MAX_RETRIES: int(5, 1, 20),
    QUEUE_RETRY_BACKOFF_ENABLED: flag(true),
    // Messages one process handles in parallel, per queue. Every handler holds a database
    // connection while it runs: keep the sum below DATABASE_POOL_MAX (a warning is logged).
    QUEUE_EVALUATION_CONCURRENCY: int(2, 1, 64),
    QUEUE_NOTIFICATION_CONCURRENCY: int(3, 1, 64),
    QUEUE_BULK_UPLOAD_CONCURRENCY: int(1, 1, 64),
    QUEUE_REPORT_CONCURRENCY: int(1, 1, 64),
    // Per-queue overrides (JSON): concurrency, ackTimeoutSeconds, maxAttempts, retryDelaysSeconds,
    // alertDepth, alertAgeSeconds, alertDeadLetters.
    QUEUE_OVERRIDES: queueOverrides,
    // Alert thresholds (logged as "queue alert" and exported as metrics): backlog depth, age of
    // the oldest message or outbox event, and open dead letters.
    QUEUE_ALERT_DEPTH_THRESHOLD: int(1_000, 1, 10_000_000),
    QUEUE_ALERT_AGE_SECONDS: int(60, 1, 86_400),
    QUEUE_ALERT_DLQ_THRESHOLD: int(1, 1, 1_000_000),
    // Which queues this process consumes: names, priority groups (high, normal, low) or "all".
    // Run separate worker deployments per group to isolate exam-time work; set
    // QUEUE_WORKERS_ENABLED=false on instances that only serve HTTP.
    QUEUE_WORKERS_ENABLED: flag(true),
    QUEUE_WORKER_QUEUES: csvList,
    QUEUE_POLL_INTERVAL_MS: int(500, 50, 10_000),
    // While a queue is consumed, its job tables are still polled this often, to recover work whose
    // message was lost or whose retry time came (the queue is the fast path, not the only one).
    QUEUE_RECOVERY_POLL_INTERVAL_MS: int(30_000, 1_000, 600_000),
    QUEUE_OUTBOX_RELAY_ENABLED: flag(true),
    QUEUE_OUTBOX_BATCH_SIZE: int(100, 1, 1_000),
    QUEUE_MONITOR_INTERVAL_MS: int(30_000, 5_000, 600_000),
    // Level 3 admit cards (docs/level3-api.md). The HMAC secret signs the QR verification token
    // (32+ characters; when unset it is derived from COOKIE_SECRET, so rotating that secret invalidates printed QR codes).
    // PUBLIC_APP_URL is the web app's base URL the QR code points at.
    ADMIT_CARD_SIGNING_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
    PUBLIC_APP_URL: z.url().optional(),

    // Certificates and scorecards (docs/certificates-api.md). CERTIFICATES_PUBLIC_API_URL is the
    // browser-reachable base of this API (…/api/v1): short-lived signed download links point at
    // it. CERTIFICATES_VERIFY_URL is the public verification page the QR code opens
    // (`${CERTIFICATES_VERIFY_URL}/<certificate number>`). Links live CERTIFICATES_LINK_TTL_SECONDS.
    CERTIFICATES_PUBLIC_API_URL: z.url().default('http://localhost:8080/api/v1'),
    CERTIFICATES_VERIFY_URL: z.url().default('http://localhost:5173/verify'),
    CERTIFICATES_LINK_TTL_SECONDS: int(300, 30, 3_600),
    CERTIFICATES_WORKER_ENABLED: flag(true),
    CERTIFICATES_VERIFY_RATE_LIMIT_MAX: int(60, 1, 10_000),
    CERTIFICATES_VERIFY_RATE_LIMIT_WINDOW_MS: int(600_000, 1_000),

    // Leaderboard (docs/leaderboard-api.md): student reads per account per window.
    LEADERBOARD_RATE_LIMIT_MAX: int(120, 1, 10_000),
    LEADERBOARD_RATE_LIMIT_WINDOW_MS: int(60_000, 1_000),

    // Engagement campaigns (docs/engagement-campaigns-api.md). The sweep runs every
    // ENGAGEMENT_SWEEP_INTERVAL_MINUTES in a process with jobs enabled; set
    // ENGAGEMENT_WORKER_ENABLED=false to switch campaign sending off (the API still serves).
    // Audiences are read in batches of ENGAGEMENT_SWEEP_BATCH_SIZE students. Student activity
    // events per account per window: ENGAGEMENT_EVENTS_RATE_LIMIT_*.
    ENGAGEMENT_WORKER_ENABLED: flag(true),
    ENGAGEMENT_SWEEP_INTERVAL_MINUTES: int(15, 1, 1_440),
    ENGAGEMENT_SWEEP_BATCH_SIZE: int(200, 10, 1_000),
    ENGAGEMENT_EVENTS_RATE_LIMIT_MAX: int(120, 1, 10_000),
    ENGAGEMENT_EVENTS_RATE_LIMIT_WINDOW_MS: int(60_000, 1_000),

    // Read only to reject an insecure override; never set this.
    NODE_TLS_REJECT_UNAUTHORIZED: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const fail = (path: string, message: string) => {
      ctx.addIssue({ code: 'custom', path: [path], message });
    };

    if (Boolean(env.TLS_CERT_FILE) !== Boolean(env.TLS_KEY_FILE)) {
      fail('TLS_CERT_FILE', 'TLS_CERT_FILE and TLS_KEY_FILE must be set together');
    }
    if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
      fail('NODE_TLS_REJECT_UNAUTHORIZED', 'disabling TLS certificate verification is forbidden');
    }

    if (env.SESSION_REFRESH_COOKIE_NAME === env.SESSION_COOKIE_NAME) {
      fail('SESSION_REFRESH_COOKIE_NAME', 'must differ from SESSION_COOKIE_NAME');
    }
    if (env.SESSION_REFRESH_COOKIE_NAME.startsWith('__Host-')) {
      // __Host- cookies must use Path=/, but the refresh cookie is scoped to the auth routes.
      fail('SESSION_REFRESH_COOKIE_NAME', 'cannot use the __Host- prefix; use __Secure-');
    }

    if (env.CAPTCHA_PROVIDER !== 'mock' && !env.CAPTCHA_SECRET_KEY) {
      fail('CAPTCHA_SECRET_KEY', `is required when CAPTCHA_PROVIDER is ${env.CAPTCHA_PROVIDER}`);
    }

    if (env.PAYMENTS_PROVIDER === 'razorpay') {
      for (const name of [
        'RAZORPAY_KEY_ID',
        'RAZORPAY_KEY_SECRET',
        'RAZORPAY_WEBHOOK_SECRET',
      ] as const) {
        if (!env[name]) fail(name, 'is required when PAYMENTS_PROVIDER is razorpay');
      }
    }

    if (env.EMAIL_PROVIDER === 'smtp') {
      for (const name of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_FROM'] as const) {
        if (!env[name]) fail(name, 'is required when EMAIL_PROVIDER is smtp');
      }
    }

    if (env.QUEUE_PROVIDER === 'sqs' && env.QUEUE_URL === undefined) {
      fail('QUEUE_URL', 'is required when QUEUE_PROVIDER is sqs');
    }
    if (env.QUEUE_URL !== undefined && !env.QUEUE_URL.endsWith('/')) {
      fail('QUEUE_URL', 'must be the queue URL prefix and end with "/"');
    }
    for (const entry of env.QUEUE_WORKER_QUEUES) {
      if (entry !== 'all' && !isQueueName(entry) && !isQueuePriority(entry)) {
        fail('QUEUE_WORKER_QUEUES', `unknown queue or priority "${entry.slice(0, 40)}"`);
      }
    }

    if (!DEPLOYED_ENVIRONMENTS.has(env.APP_ENV)) return;

    if (env.CAPTCHA_PROVIDER === 'mock') {
      fail('CAPTCHA_PROVIDER', 'must be a real provider in staging and production');
    }
    if (env.PAYMENTS_PROVIDER === 'mock') {
      fail('PAYMENTS_PROVIDER', 'must be a real payment gateway in staging and production');
    }

    if (env.DATABASE_SSL_MODE !== 'verify-full') {
      fail('DATABASE_SSL_MODE', 'must be "verify-full" in staging and production');
    }
    if (env.REQUIRE_HTTPS === false) {
      fail('REQUIRE_HTTPS', 'cannot be disabled in staging and production');
    }
    if (env.TRUST_PROXY === true) {
      fail('TRUST_PROXY', 'must list proxy IPs/CIDRs or a hop count, not "true"');
    }
    if (env.AUDIT_SINK === 'log') {
      fail('AUDIT_SINK', 'must be "database" in staging and production (durable audit trail)');
    }
    if (env.METRICS_ENABLED === true && !env.METRICS_TOKEN) {
      fail('METRICS_TOKEN', 'is required in staging and production when METRICS_ENABLED is true');
    }
    if (env.OTEL_ENABLED && !env.OTEL_EXPORTER_OTLP_ENDPOINT) {
      fail('OTEL_EXPORTER_OTLP_ENDPOINT', 'is required when OTEL_ENABLED is true');
    }
    if (env.LOG_PRETTY) {
      fail('LOG_PRETTY', 'must be false in staging and production (structured JSON only)');
    }
    const insecureOrigin = env.CORS_ALLOWED_ORIGINS.find(
      (origin) => !origin.startsWith('https://'),
    );
    if (insecureOrigin !== undefined) {
      fail('CORS_ALLOWED_ORIGINS', 'every origin must use https:// in staging and production');
    }
    if (!env.AUTH_PASSWORD_RESET_URL.startsWith('https://')) {
      fail('AUTH_PASSWORD_RESET_URL', 'must use https:// in staging and production');
    }
    if (!env.AUTH_INVITATION_URL.startsWith('https://')) {
      fail('AUTH_INVITATION_URL', 'must use https:// in staging and production');
    }
    if (env.REDIS_URL !== undefined) {
      if (!env.REDIS_URL.startsWith('rediss://')) {
        fail('REDIS_URL', 'must use rediss:// (TLS) in staging and production');
      }
      if (!/^rediss?:\/\/[^@/]*:[^@/]+@/.test(env.REDIS_URL)) {
        fail(
          'REDIS_URL',
          'must carry credentials (AUTH token or ACL user) in staging and production',
        );
      }
    }
    if (env.QUEUE_URL !== undefined && !env.QUEUE_URL.startsWith('https://')) {
      fail('QUEUE_URL', 'must use https:// in staging and production');
    }
    for (const key of ['CERTIFICATES_PUBLIC_API_URL', 'CERTIFICATES_VERIFY_URL'] as const) {
      if (!env[key].startsWith('https://'))
        fail(key, 'must use https:// in staging and production');
    }
    if (/change[-_]?me|placeholder|example/i.test(env.COOKIE_SECRET)) {
      fail('COOKIE_SECRET', 'must be a generated secret, not the .env.example placeholder');
    }
  });

export type RawEnv = z.infer<typeof envSchema>;

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { z } from 'zod';

import type { RetentionTable } from '../modules/log-retention/log-retention.policy.js';
import { QUEUE_CATALOG, QUEUE_NAMES, type QueueName } from '../queue/queue.constants.js';

import {
  type AppEnvironment,
  DEPLOYED_ENVIRONMENTS,
  envSchema,
  type QueueOverride,
  type RawEnv,
} from './env.schema.js';

export type { AppEnvironment } from './env.schema.js';

export type DatabaseSslMode = RawEnv['DATABASE_SSL_MODE'];
export type LogLevel = RawEnv['LOG_LEVEL'];

/** Typed, validated application configuration. Never read `process.env` outside `config/`. */
export interface AppConfig {
  readonly env: AppEnvironment;
  /** True for staging and production: shared infrastructure, production-grade security. */
  readonly isDeployed: boolean;
  readonly app: { readonly name: string; readonly version: string };
  readonly server: {
    readonly host: string;
    readonly port: number;
    readonly apiPrefix: string;
    readonly trustProxy: boolean | number | string[];
    readonly requireHttps: boolean;
    /** Frontend and API are on different sites: cookies are SameSite=None; Secure. */
    readonly crossSiteCookies: boolean;
    readonly tls: { readonly certFile: string; readonly keyFile: string } | null;
    readonly bodyLimitBytes: number;
    readonly requestTimeoutMs: number;
    readonly keepAliveTimeoutMs: number;
    readonly shutdownGraceMs: number;
  };
  readonly security: {
    readonly corsAllowedOrigins: readonly string[];
    readonly rateLimit: { readonly max: number; readonly windowMs: number };
    readonly cookieSecret: string;
    readonly session: {
      /** Cookie carrying the access token (sent with every request). */
      readonly cookieName: string;
      readonly ttlMinutes: number;
      readonly idleTimeoutMinutes: number;
      readonly accessTokenTtlMinutes: number;
      /** Cookie carrying the refresh token (sent only to the auth routes). */
      readonly refreshCookieName: string;
      readonly refreshReuseGraceSeconds: number;
    };
  };
  readonly database: {
    readonly url: string;
    readonly ssl: { readonly mode: DatabaseSslMode; readonly caFile: string | null };
    readonly pool: {
      readonly max: number;
      readonly idleTimeoutMs: number;
      readonly connectionTimeoutMs: number;
    };
    readonly statementTimeoutMs: number;
    readonly slowQueryMs: number;
    readonly startup: { readonly retries: number; readonly retryDelayMs: number };
  };
  readonly logging: { readonly level: LogLevel; readonly pretty: boolean };
  /** APM: Prometheus metrics, OpenTelemetry tracing, browser telemetry (docs/apm-tracing-metrics-api.md). */
  readonly observability: {
    readonly metrics: {
      readonly enabled: boolean;
      /** Bearer token the scraper presents; null = the endpoint answers 404. */
      readonly token: string | null;
      readonly allowedCidrs: readonly string[];
    };
    readonly tracing: {
      readonly enabled: boolean;
      readonly endpoint: string | null;
      readonly serviceName: string;
      readonly sampleRatio: number;
      readonly slowRequestMs: number;
    };
    readonly clientTelemetryEnabled: boolean;
  };
  /** Alerting and incident response (docs/alerting-operations-api.md). */
  readonly operations: {
    /** Bearer token Alertmanager presents; null = the webhook answers 404. */
    readonly webhookToken: string | null;
    readonly autoIncidents: boolean;
    readonly webhookRateLimitPerMinute: number;
    readonly examWindow: {
      readonly enabled: boolean;
      readonly prepMinutes: number;
      readonly graceMinutes: number;
    };
    readonly tlsHosts: readonly string[];
    readonly cdnUrl: string | null;
  };
  /** Admin support lookup (docs/admin-support-api.md). */
  readonly support: {
    readonly rateLimitPerMinute: number;
    /** Base URLs of the monitoring tools; null = no link of that kind. */
    readonly links: {
      readonly grafana: string | null;
      readonly logs: string | null;
      readonly trace: string | null;
      readonly sentry: string | null;
    };
  };
  /** Health probes on a separate port (0 = off) and the housekeeping retention job. */
  readonly workerHealthPort: number;
  readonly retention: {
    readonly enabled: boolean;
    readonly dryRun: boolean;
    readonly intervalHours: number;
    readonly batchSize: number;
    readonly runBudgetSeconds: number;
    readonly overrides: Readonly<Partial<Record<RetentionTable, number>>>;
  };
  /** Error tracking (docs/error-tracking-api.md). */
  readonly errorTracking: { readonly enabled: boolean };
  readonly audit: { readonly enabled: boolean; readonly sink: 'log' | 'database' };
  readonly docs: { readonly openApiEnabled: boolean };
  readonly integrations: {
    readonly mode: RawEnv['INTEGRATIONS_MODE'];
    readonly http: { readonly timeoutMs: number; readonly maxRetries: number };
    /** MSG91 OTP widget token check; `null` = not configured. */
    readonly msg91: { readonly authKey: string } | null;
  };
  readonly featureFlags: readonly string[];
  readonly publicSite: {
    /** Organization shown on the public website; `null` = nothing published yet. */
    readonly organizationId: string | null;
    readonly timeZone: string;
    readonly eligibilityRateLimit: { readonly max: number; readonly windowMs: number };
  };
  readonly payments: {
    readonly provider: RawEnv['PAYMENTS_PROVIDER'];
    /** Set only when `provider` is `razorpay` (the schema then requires every value). */
    readonly razorpay: {
      readonly keyId: string;
      readonly keySecret: string;
      readonly webhookSecret: string;
    } | null;
  };
  readonly contact: {
    readonly captcha: {
      readonly provider: RawEnv['CAPTCHA_PROVIDER'];
      readonly secretKey: string | null;
    };
    readonly notifyEmails: readonly string[];
    readonly rateLimit: { readonly max: number; readonly windowMs: number };
  };
  readonly auth: {
    readonly registration: {
      /** Organization that self-registered students join; `null` keeps registration closed. */
      readonly organizationId: string | null;
      readonly rateLimit: { readonly max: number; readonly windowMs: number };
      /** Lifetime of the signed registration-flow cookie. */
      readonly flowTtlMinutes: number;
    };
    readonly otp: {
      readonly requiredChannels: readonly ('email' | 'mobile')[];
      readonly ttlSeconds: number;
      readonly maxAttempts: number;
      readonly maxResends: number;
      readonly resendCooldownSeconds: number;
      readonly rateLimit: { readonly max: number; readonly windowMs: number };
    };
    readonly login: {
      readonly rememberMe: { readonly ttlMinutes: number; readonly idleTimeoutMinutes: number };
      readonly lockout: {
        readonly maxAttempts: number;
        readonly durationMinutes: number;
        readonly resetWindowMinutes: number;
      };
      readonly rateLimit: { readonly max: number; readonly windowMs: number };
    };
    readonly sessionPolicy: {
      /** Idle timeout for administrator sessions (default; tenant setting overrides). */
      readonly adminIdleTimeoutMinutes: number;
      readonly idleWarningSeconds: number;
      /** Extra time after an exam attempt's deadline during which its session stays valid. */
      readonly examGraceSeconds: number;
      /** End the current session too when the password is changed. */
      readonly passwordChangeSignsOutCurrent: boolean;
    };
    readonly passwordReset: {
      readonly methods: readonly ('email' | 'mobile')[];
      /** Frontend reset page; the email link is `${resetUrl}?token=…`. */
      readonly resetUrl: string;
      readonly linkTtlMinutes: number;
      readonly otpLength: number;
      readonly otpTtlSeconds: number;
      readonly otpMaxAttempts: number;
      readonly cooldownSeconds: number;
      readonly maxRequests: number;
      readonly windowMinutes: number;
      readonly rateLimit: { readonly max: number; readonly windowMs: number };
    };
    readonly invitations: {
      /** Frontend accept page; the email link is `${acceptUrl}?token=…`. */
      readonly acceptUrl: string;
      readonly ttlHours: number;
      readonly resendCooldownSeconds: number;
      readonly rateLimit: { readonly max: number; readonly windowMs: number };
    };
  };
  readonly schools: {
    readonly logoMaxBytes: number;
    readonly exportMaxRows: number;
  };
  readonly bulkUploads: {
    readonly maxBytes: number;
    /** Data rows per file, the header excluded. */
    readonly maxRows: number;
    /** A validated upload not confirmed within this expires. */
    readonly confirmWithinHours: number;
    /** Original files are deleted this long after upload; results stay. */
    readonly retentionDays: number;
  };
  readonly email: {
    /** Test emails from template management, per client IP. */
    readonly testRateLimit: { readonly max: number; readonly windowMs: number };
    readonly notifications: {
      /** Sends per email before it is FAILED. */
      readonly maxAttempts: number;
      /** First retry delay; it doubles with every attempt. */
      readonly retryBaseSeconds: number;
    };
    /** HMAC secret of the delivery webhook; `null` = the webhook is not configured. */
    readonly webhookSecret: string | null;
    readonly provider: RawEnv['EMAIL_PROVIDER'];
    /** Set when `provider` is `smtp`. */
    readonly smtp: {
      readonly host: string;
      readonly port: number;
      readonly secure: boolean;
      readonly user: string;
      readonly password: string;
      readonly from: string;
    } | null;
  };
  readonly messaging: {
    /** Sends per SMS or WhatsApp message before it is FAILED. */
    readonly maxAttempts: number;
    readonly retryBaseSeconds: number;
    /** How often an administrator may re-queue one failed message. */
    readonly manualRetryLimit: number;
    /** HMAC secret of the delivery webhook; `null` = the webhook is not configured. */
    readonly webhookSecret: string | null;
    /** A DLT template ID is mandatory before an SMS template is activated. */
    readonly dltRequired: boolean;
    /** Whether this deployment has a WhatsApp provider. */
    readonly whatsappAvailable: boolean;
  };
  readonly jobs: {
    /** Whether this process polls the background job tables. */
    readonly enabled: boolean;
    readonly pollIntervalMs: number;
  };
  readonly admitCards: {
    /** HMAC key of the QR verification token. */
    readonly signingSecret: string;
    /** Web app base URL (no trailing slash) the QR code points at. */
    readonly publicBaseUrl: string;
  };
  readonly evaluation: {
    /** Whether this process runs the exam evaluation worker (needs jobs.enabled too). */
    readonly workerEnabled: boolean;
    /** Attempts evaluated in parallel by this process. */
    readonly concurrency: number;
    /** Jobs claimed per worker tick. */
    readonly batchSize: number;
  };
  readonly studyMaterials: {
    /** Lifetime of a signed view or download URL. */
    readonly signedUrlTtlSeconds: number;
    /** Largest document upload (PDF, Office, image). */
    readonly maxFileBytes: number;
    /** Largest video upload. */
    readonly maxVideoBytes: number;
    /** Allowed video link host suffixes, lower case. */
    readonly videoProviders: readonly string[];
  };
  /** Distributed cache (docs/caching.md). `redis` is null when the cache is disabled. */
  readonly cache: {
    readonly redis: {
      readonly url: string;
      readonly cluster: boolean;
      readonly connectTimeoutMs: number;
      readonly commandTimeoutMs: number;
    } | null;
    readonly keyPrefix: string;
    readonly breaker: { readonly failureThreshold: number; readonly openMs: number };
    readonly ttlJitterPercent: number;
    readonly ttlSeconds: {
      readonly examConfig: number;
      readonly examPaperBuffer: number;
      readonly leaderboard: number;
      readonly dashboard: number;
      readonly config: number;
    };
    readonly prewarm: {
      readonly enabled: boolean;
      readonly leadMinutes: number;
      readonly maxAttempts: number;
      readonly batchSize: number;
    };
    /** Shared secret for `GET /health/redis`; null = local/test only. */
    readonly internalHealthToken: string | null;
  };
  /** Message queue (docs/message-queue.md, ADR 0024). Per-queue settings: `queueSettings()`. */
  readonly queue: {
    readonly provider: 'postgres' | 'sqs';
    /** Set when the provider is sqs. */
    readonly sqs: { readonly queueUrlPrefix: string; readonly region: string } | null;
    readonly prefix: string;
    readonly maxAttempts: number;
    readonly backoffEnabled: boolean;
    readonly concurrency: Readonly<Record<QueueName, number>>;
    readonly overrides: Readonly<Partial<Record<QueueName, QueueOverride>>>;
    readonly alerts: {
      readonly depth: number;
      readonly ageSeconds: number;
      readonly deadLetters: number;
    };
    readonly workers: {
      readonly enabled: boolean;
      /** The queues this process consumes (resolved from names and priority groups). */
      readonly queues: readonly QueueName[];
    };
    readonly pollIntervalMs: number;
    readonly recoveryPollIntervalMs: number;
    readonly outbox: { readonly relayEnabled: boolean; readonly batchSize: number };
    readonly monitorIntervalMs: number;
  };
  readonly certificates: {
    /** Browser-reachable base of this API (`…/api/v1`); signed download links point at it. */
    readonly publicApiUrl: string;
    /** Public verification page; the QR code opens `${verifyUrl}/<certificate number>`. */
    readonly verifyUrl: string;
    /** Lifetime of a signed download link, in seconds. */
    readonly linkTtlSeconds: number;
    /** Whether this process issues certificates in the background (needs jobs.enabled too). */
    readonly workerEnabled: boolean;
    readonly verifyRateLimit: { readonly max: number; readonly windowMs: number };
  };
  readonly leaderboard: {
    /** Student leaderboard reads per account per window. */
    readonly rateLimit: { readonly max: number; readonly windowMs: number };
  };
  readonly engagement: {
    /** Whether this process sends engagement campaigns in the background (needs jobs.enabled too). */
    readonly workerEnabled: boolean;
    /** Minutes between two sweeps of the active campaigns. */
    readonly sweepIntervalMinutes: number;
    /** Students read per batch while evaluating an audience. */
    readonly sweepBatchSize: number;
    /** Student activity events per account per window. */
    readonly eventsRateLimit: { readonly max: number; readonly windowMs: number };
  };
}

/** Thrown when the environment is invalid. Lists variable names only, never their values. */
export class ConfigValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

/** Treats `VAR=` (empty) the same as unset, so defaults apply. */
function withoutEmptyValues(source: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') result[key] = value;
  }
  return result;
}

function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const name = issue.path.map(String).join('.') || '(root)';
    return `${name}: ${issue.message}`;
  });
}

/** Version from package.json (two levels up from both src/config and dist/config). */
function packageVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    const parsed = z.object({ version: z.string() }).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function loadConfig(
  source: NodeJS.ProcessEnv = process.env,
  version = packageVersion(),
): AppConfig {
  const parsed = envSchema.safeParse(withoutEmptyValues(source));
  if (!parsed.success) throw new ConfigValidationError(formatIssues(parsed.error));
  const env = parsed.data;
  const isDeployed = DEPLOYED_ENVIRONMENTS.has(env.APP_ENV);

  return {
    env: env.APP_ENV,
    isDeployed,
    app: { name: env.APP_NAME, version },
    server: {
      host: env.HOST,
      port: env.PORT,
      apiPrefix: env.API_PREFIX,
      trustProxy: env.TRUST_PROXY,
      requireHttps: env.REQUIRE_HTTPS ?? isDeployed,
      crossSiteCookies: env.COOKIE_CROSS_SITE,
      tls:
        env.TLS_CERT_FILE && env.TLS_KEY_FILE
          ? { certFile: env.TLS_CERT_FILE, keyFile: env.TLS_KEY_FILE }
          : null,
      bodyLimitBytes: env.BODY_LIMIT_BYTES,
      requestTimeoutMs: env.REQUEST_TIMEOUT_MS,
      keepAliveTimeoutMs: env.KEEP_ALIVE_TIMEOUT_MS,
      shutdownGraceMs: env.SHUTDOWN_GRACE_MS,
    },
    security: {
      corsAllowedOrigins: env.CORS_ALLOWED_ORIGINS,
      rateLimit: { max: env.RATE_LIMIT_MAX, windowMs: env.RATE_LIMIT_WINDOW_MS },
      cookieSecret: env.COOKIE_SECRET,
      session: {
        cookieName: env.SESSION_COOKIE_NAME,
        ttlMinutes: env.SESSION_TTL_MINUTES,
        idleTimeoutMinutes: env.SESSION_IDLE_TIMEOUT_MINUTES,
        accessTokenTtlMinutes: env.SESSION_ACCESS_TOKEN_TTL_MINUTES,
        refreshCookieName: env.SESSION_REFRESH_COOKIE_NAME,
        refreshReuseGraceSeconds: env.SESSION_REFRESH_REUSE_GRACE_SECONDS,
      },
    },
    database: {
      url: env.DATABASE_URL,
      ssl: { mode: env.DATABASE_SSL_MODE, caFile: env.DATABASE_SSL_CA_FILE ?? null },
      pool: {
        max: env.DATABASE_POOL_MAX,
        idleTimeoutMs: env.DATABASE_IDLE_TIMEOUT_MS,
        connectionTimeoutMs: env.DATABASE_CONNECT_TIMEOUT_MS,
      },
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
      slowQueryMs: env.DATABASE_SLOW_QUERY_MS,
      startup: {
        retries: env.DATABASE_STARTUP_RETRIES,
        retryDelayMs: env.DATABASE_STARTUP_RETRY_DELAY_MS,
      },
    },
    logging: { level: env.LOG_LEVEL, pretty: env.LOG_PRETTY },
    observability: {
      metrics: {
        // Staging/production: only with a token, so the endpoint is never reachable without one.
        enabled: env.METRICS_ENABLED ?? (!isDeployed || env.METRICS_TOKEN !== undefined),
        token: env.METRICS_TOKEN ?? null,
        allowedCidrs: env.METRICS_ALLOWED_CIDRS,
      },
      tracing: {
        enabled: env.OTEL_ENABLED,
        endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT ?? null,
        serviceName: env.OTEL_SERVICE_NAME,
        sampleRatio: env.OTEL_TRACES_SAMPLER_RATIO ?? (isDeployed ? 0.1 : 1),
        slowRequestMs: env.OTEL_SLOW_REQUEST_MS,
      },
      clientTelemetryEnabled: env.CLIENT_TELEMETRY_ENABLED,
    },
    operations: {
      webhookToken: env.ALERT_WEBHOOK_TOKEN ?? null,
      autoIncidents: env.OPS_AUTO_INCIDENTS,
      webhookRateLimitPerMinute: env.OPS_WEBHOOK_RATE_LIMIT_PER_MINUTE,
      examWindow: {
        enabled: env.OPS_EXAM_WINDOW_ENABLED,
        prepMinutes: env.OPS_EXAM_WINDOW_PREP_MINUTES,
        graceMinutes: env.OPS_EXAM_WINDOW_GRACE_MINUTES,
      },
      tlsHosts: env.OPS_TLS_HOSTS,
      cdnUrl: env.OPS_CDN_URL ?? null,
    },
    support: {
      rateLimitPerMinute: env.SUPPORT_RATE_LIMIT_PER_MINUTE,
      links: {
        grafana: env.GRAFANA_BASE_URL ?? null,
        logs: env.LOGS_BASE_URL ?? null,
        trace: env.TRACE_BASE_URL ?? null,
        sentry: env.SENTRY_BASE_URL ?? null,
      },
    },
    workerHealthPort: env.WORKER_HEALTH_PORT,
    retention: {
      enabled: env.RETENTION_ENABLED,
      dryRun: env.RETENTION_DRY_RUN,
      intervalHours: env.RETENTION_INTERVAL_HOURS,
      batchSize: env.RETENTION_BATCH_SIZE,
      runBudgetSeconds: env.RETENTION_RUN_BUDGET_SECONDS,
      overrides: env.RETENTION_OVERRIDES,
    },
    errorTracking: { enabled: env.SENTRY_DSN !== undefined },
    audit: {
      enabled: env.AUDIT_LOG_ENABLED,
      sink: env.AUDIT_SINK ?? (isDeployed ? 'database' : 'log'),
    },
    docs: { openApiEnabled: env.OPENAPI_ENABLED ?? env.APP_ENV !== 'production' },
    integrations: {
      mode: env.INTEGRATIONS_MODE,
      http: { timeoutMs: env.OUTBOUND_HTTP_TIMEOUT_MS, maxRetries: env.OUTBOUND_HTTP_MAX_RETRIES },
      msg91: env.MSG91_AUTH_KEY ? { authKey: env.MSG91_AUTH_KEY } : null,
    },
    featureFlags: env.FEATURE_FLAGS,
    publicSite: {
      organizationId:
        env.PUBLIC_SITE_ORGANIZATION_ID ?? env.AUTH_REGISTRATION_ORGANIZATION_ID ?? null,
      timeZone: env.PUBLIC_SITE_TIME_ZONE,
      eligibilityRateLimit: {
        max: env.PUBLIC_ELIGIBILITY_RATE_LIMIT_MAX,
        windowMs: env.PUBLIC_ELIGIBILITY_RATE_LIMIT_WINDOW_MS,
      },
    },
    payments: {
      provider: env.PAYMENTS_PROVIDER,
      razorpay:
        env.PAYMENTS_PROVIDER === 'razorpay' &&
        env.RAZORPAY_KEY_ID &&
        env.RAZORPAY_KEY_SECRET &&
        env.RAZORPAY_WEBHOOK_SECRET
          ? {
              keyId: env.RAZORPAY_KEY_ID,
              keySecret: env.RAZORPAY_KEY_SECRET,
              webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
            }
          : null,
    },
    contact: {
      captcha: { provider: env.CAPTCHA_PROVIDER, secretKey: env.CAPTCHA_SECRET_KEY ?? null },
      notifyEmails: env.CONTACT_NOTIFY_EMAILS,
      rateLimit: { max: env.CONTACT_RATE_LIMIT_MAX, windowMs: env.CONTACT_RATE_LIMIT_WINDOW_MS },
    },
    auth: {
      registration: {
        organizationId: env.AUTH_REGISTRATION_ORGANIZATION_ID ?? null,
        rateLimit: {
          max: env.AUTH_REGISTER_RATE_LIMIT_MAX,
          windowMs: env.AUTH_REGISTER_RATE_LIMIT_WINDOW_MS,
        },
        flowTtlMinutes: env.AUTH_REGISTRATION_FLOW_TTL_MINUTES,
      },
      otp: {
        requiredChannels: [...new Set(env.AUTH_OTP_REQUIRED_CHANNELS)],
        ttlSeconds: env.AUTH_OTP_TTL_SECONDS,
        maxAttempts: env.AUTH_OTP_MAX_ATTEMPTS,
        maxResends: env.AUTH_OTP_MAX_RESENDS,
        resendCooldownSeconds: env.AUTH_OTP_RESEND_COOLDOWN_SECONDS,
        rateLimit: {
          max: env.AUTH_OTP_RATE_LIMIT_MAX,
          windowMs: env.AUTH_OTP_RATE_LIMIT_WINDOW_MS,
        },
      },
      login: {
        rememberMe: {
          ttlMinutes: env.AUTH_REMEMBER_ME_TTL_MINUTES,
          idleTimeoutMinutes: env.AUTH_REMEMBER_ME_IDLE_TIMEOUT_MINUTES,
        },
        lockout: {
          maxAttempts: env.AUTH_LOCKOUT_MAX_ATTEMPTS,
          durationMinutes: env.AUTH_LOCKOUT_DURATION_MINUTES,
          resetWindowMinutes: env.AUTH_LOCKOUT_RESET_WINDOW_MINUTES,
        },
        rateLimit: {
          max: env.AUTH_LOGIN_RATE_LIMIT_MAX,
          windowMs: env.AUTH_LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
      sessionPolicy: {
        adminIdleTimeoutMinutes: env.AUTH_ADMIN_IDLE_TIMEOUT_MINUTES,
        idleWarningSeconds: env.AUTH_IDLE_WARNING_SECONDS,
        examGraceSeconds: env.AUTH_EXAM_SESSION_GRACE_SECONDS,
        passwordChangeSignsOutCurrent: env.AUTH_PASSWORD_CHANGE_SIGN_OUT_CURRENT,
      },
      passwordReset: {
        methods: [...new Set(env.AUTH_PASSWORD_RESET_METHODS)],
        resetUrl: env.AUTH_PASSWORD_RESET_URL,
        linkTtlMinutes: env.AUTH_PASSWORD_RESET_LINK_TTL_MINUTES,
        otpLength: env.AUTH_PASSWORD_RESET_OTP_LENGTH,
        otpTtlSeconds: env.AUTH_PASSWORD_RESET_OTP_TTL_SECONDS,
        otpMaxAttempts: env.AUTH_PASSWORD_RESET_OTP_MAX_ATTEMPTS,
        cooldownSeconds: env.AUTH_PASSWORD_RESET_COOLDOWN_SECONDS,
        maxRequests: env.AUTH_PASSWORD_RESET_MAX_REQUESTS,
        windowMinutes: env.AUTH_PASSWORD_RESET_WINDOW_MINUTES,
        rateLimit: {
          max: env.AUTH_PASSWORD_RESET_RATE_LIMIT_MAX,
          windowMs: env.AUTH_PASSWORD_RESET_RATE_LIMIT_WINDOW_MS,
        },
      },
      invitations: {
        acceptUrl: env.AUTH_INVITATION_URL,
        ttlHours: env.AUTH_INVITATION_TTL_HOURS,
        resendCooldownSeconds: env.AUTH_INVITATION_RESEND_COOLDOWN_SECONDS,
        rateLimit: {
          max: env.AUTH_INVITATION_RATE_LIMIT_MAX,
          windowMs: env.AUTH_INVITATION_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    schools: {
      logoMaxBytes: env.SCHOOLS_LOGO_MAX_BYTES,
      exportMaxRows: env.SCHOOLS_EXPORT_MAX_ROWS,
    },
    bulkUploads: {
      maxBytes: env.BULK_UPLOAD_MAX_BYTES,
      maxRows: env.BULK_UPLOAD_MAX_ROWS,
      confirmWithinHours: env.BULK_UPLOAD_CONFIRM_WITHIN_HOURS,
      retentionDays: env.BULK_UPLOAD_RETENTION_DAYS,
    },
    email: {
      testRateLimit: {
        max: env.EMAIL_TEST_RATE_LIMIT_MAX,
        windowMs: env.EMAIL_TEST_RATE_LIMIT_WINDOW_MS,
      },
      notifications: {
        maxAttempts: env.EMAIL_NOTIFICATIONS_MAX_ATTEMPTS,
        retryBaseSeconds: env.EMAIL_NOTIFICATIONS_RETRY_BASE_SECONDS,
      },
      webhookSecret: env.EMAIL_WEBHOOK_SECRET ?? null,
      provider: env.EMAIL_PROVIDER,
      smtp:
        env.EMAIL_PROVIDER === 'smtp' &&
        env.SMTP_HOST &&
        env.SMTP_USER &&
        env.SMTP_PASSWORD &&
        env.EMAIL_FROM
          ? {
              host: env.SMTP_HOST,
              port: env.SMTP_PORT,
              secure: env.SMTP_SECURE,
              user: env.SMTP_USER,
              password: env.SMTP_PASSWORD,
              from: env.EMAIL_FROM,
            }
          : null,
    },
    messaging: {
      maxAttempts: env.MESSAGING_MAX_ATTEMPTS,
      retryBaseSeconds: env.MESSAGING_RETRY_BASE_SECONDS,
      manualRetryLimit: env.MESSAGING_MANUAL_RETRY_LIMIT,
      webhookSecret: env.MESSAGING_WEBHOOK_SECRET ?? null,
      dltRequired: env.SMS_DLT_REQUIRED,
      whatsappAvailable: env.WHATSAPP_INTEGRATION_ENABLED,
    },
    jobs: {
      enabled: env.JOBS_ENABLED,
      pollIntervalMs: env.JOBS_POLL_INTERVAL_MS,
    },
    admitCards: {
      signingSecret:
        env.ADMIT_CARD_SIGNING_SECRET ??
        createHmac('sha256', env.COOKIE_SECRET).update('admit-card-signing').digest('hex'),
      publicBaseUrl: (
        env.PUBLIC_APP_URL ??
        env.CORS_ALLOWED_ORIGINS[0] ??
        'http://localhost:5173'
      ).replace(/\/+$/, ''),
    },
    evaluation: {
      workerEnabled: env.EVALUATION_WORKER_ENABLED,
      concurrency: env.EVALUATION_WORKER_CONCURRENCY,
      batchSize: env.EVALUATION_WORKER_BATCH_SIZE,
    },
    certificates: {
      publicApiUrl: env.CERTIFICATES_PUBLIC_API_URL.replace(/\/+$/, ''),
      verifyUrl: env.CERTIFICATES_VERIFY_URL.replace(/\/+$/, ''),
      linkTtlSeconds: env.CERTIFICATES_LINK_TTL_SECONDS,
      workerEnabled: env.CERTIFICATES_WORKER_ENABLED,
      verifyRateLimit: {
        max: env.CERTIFICATES_VERIFY_RATE_LIMIT_MAX,
        windowMs: env.CERTIFICATES_VERIFY_RATE_LIMIT_WINDOW_MS,
      },
    },
    leaderboard: {
      rateLimit: {
        max: env.LEADERBOARD_RATE_LIMIT_MAX,
        windowMs: env.LEADERBOARD_RATE_LIMIT_WINDOW_MS,
      },
    },
    engagement: {
      workerEnabled: env.ENGAGEMENT_WORKER_ENABLED,
      sweepIntervalMinutes: env.ENGAGEMENT_SWEEP_INTERVAL_MINUTES,
      sweepBatchSize: env.ENGAGEMENT_SWEEP_BATCH_SIZE,
      eventsRateLimit: {
        max: env.ENGAGEMENT_EVENTS_RATE_LIMIT_MAX,
        windowMs: env.ENGAGEMENT_EVENTS_RATE_LIMIT_WINDOW_MS,
      },
    },
    studyMaterials: {
      signedUrlTtlSeconds: env.STUDY_MATERIALS_SIGNED_URL_TTL_SECONDS,
      maxFileBytes: env.STUDY_MATERIALS_MAX_FILE_BYTES,
      maxVideoBytes: env.STUDY_MATERIALS_MAX_VIDEO_BYTES,
      videoProviders: env.STUDY_MATERIALS_VIDEO_PROVIDERS,
    },
    cache: {
      redis: env.REDIS_URL
        ? {
            url: env.REDIS_URL,
            cluster: env.REDIS_CLUSTER,
            connectTimeoutMs: env.REDIS_CONNECT_TIMEOUT_MS,
            commandTimeoutMs: env.REDIS_COMMAND_TIMEOUT_MS,
          }
        : null,
      keyPrefix: env.REDIS_KEY_PREFIX,
      breaker: {
        failureThreshold: env.CACHE_BREAKER_FAILURE_THRESHOLD,
        openMs: env.CACHE_BREAKER_OPEN_MS,
      },
      ttlJitterPercent: env.CACHE_TTL_JITTER_PERCENT,
      ttlSeconds: {
        examConfig: env.CACHE_TTL_EXAM_CONFIG_SECONDS,
        examPaperBuffer: env.CACHE_TTL_EXAM_PAPER_BUFFER_SECONDS,
        leaderboard: env.CACHE_TTL_LEADERBOARD_SECONDS,
        dashboard: env.CACHE_TTL_DASHBOARD_SECONDS,
        config: env.CACHE_TTL_CONFIG_SECONDS,
      },
      prewarm: {
        enabled: env.CACHE_PREWARM_ENABLED,
        leadMinutes: env.CACHE_PREWARM_LEAD_MINUTES,
        maxAttempts: env.CACHE_PREWARM_MAX_ATTEMPTS,
        batchSize: env.CACHE_PREWARM_BATCH_SIZE,
      },
      internalHealthToken: env.INTERNAL_HEALTH_TOKEN ?? null,
    },
    queue: {
      provider: env.QUEUE_PROVIDER,
      sqs:
        env.QUEUE_PROVIDER === 'sqs' && env.QUEUE_URL
          ? {
              queueUrlPrefix: env.QUEUE_URL,
              region: env.QUEUE_REGION ?? regionOf(env.QUEUE_URL) ?? 'ap-south-1',
            }
          : null,
      prefix: env.QUEUE_PREFIX,
      maxAttempts: env.QUEUE_MAX_RETRIES,
      backoffEnabled: env.QUEUE_RETRY_BACKOFF_ENABLED,
      concurrency: {
        'exam.evaluation': env.QUEUE_EVALUATION_CONCURRENCY,
        notifications: env.QUEUE_NOTIFICATION_CONCURRENCY,
        'bulk.uploads': env.QUEUE_BULK_UPLOAD_CONCURRENCY,
        reports: env.QUEUE_REPORT_CONCURRENCY,
      },
      overrides: env.QUEUE_OVERRIDES,
      alerts: {
        depth: env.QUEUE_ALERT_DEPTH_THRESHOLD,
        ageSeconds: env.QUEUE_ALERT_AGE_SECONDS,
        deadLetters: env.QUEUE_ALERT_DLQ_THRESHOLD,
      },
      workers: {
        enabled: env.QUEUE_WORKERS_ENABLED,
        queues: resolveWorkerQueues(env.QUEUE_WORKER_QUEUES),
      },
      pollIntervalMs: env.QUEUE_POLL_INTERVAL_MS,
      recoveryPollIntervalMs: env.QUEUE_RECOVERY_POLL_INTERVAL_MS,
      outbox: {
        relayEnabled: env.QUEUE_OUTBOX_RELAY_ENABLED,
        batchSize: env.QUEUE_OUTBOX_BATCH_SIZE,
      },
      monitorIntervalMs: env.QUEUE_MONITOR_INTERVAL_MS,
    },
  };
}

/** `sqs.<region>.amazonaws.com` → the region; null for any other host (a local emulator). */
function regionOf(url: string): string | null {
  const match = /^https?:\/\/sqs\.([a-z0-9-]+)\.amazonaws\.com\//.exec(url);
  return match?.[1] ?? null;
}

/** Names and priority groups to queue names; empty or "all" = every queue. */
function resolveWorkerQueues(entries: readonly string[]): readonly QueueName[] {
  if (entries.length === 0 || entries.includes('all')) return QUEUE_NAMES;
  return QUEUE_NAMES.filter(
    (name) => entries.includes(name) || entries.includes(QUEUE_CATALOG[name].priority),
  );
}

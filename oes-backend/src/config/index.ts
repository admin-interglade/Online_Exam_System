import { readFileSync } from 'node:fs';

import { z } from 'zod';

import {
  type AppEnvironment,
  DEPLOYED_ENVIRONMENTS,
  envSchema,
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
      readonly cookieName: string;
      readonly ttlMinutes: number;
      readonly idleTimeoutMinutes: number;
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
  readonly audit: { readonly enabled: boolean };
  readonly docs: { readonly openApiEnabled: boolean };
  readonly integrations: {
    readonly mode: RawEnv['INTEGRATIONS_MODE'];
    readonly http: { readonly timeoutMs: number; readonly maxRetries: number };
  };
  readonly featureFlags: readonly string[];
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
    audit: { enabled: env.AUDIT_LOG_ENABLED },
    docs: { openApiEnabled: env.OPENAPI_ENABLED ?? env.APP_ENV !== 'production' },
    integrations: {
      mode: env.INTEGRATIONS_MODE,
      http: { timeoutMs: env.OUTBOUND_HTTP_TIMEOUT_MS, maxRetries: env.OUTBOUND_HTTP_MAX_RETRIES },
    },
    featureFlags: env.FEATURE_FLAGS,
  };
}

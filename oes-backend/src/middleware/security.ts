import cookieParser from 'cookie-parser';
import cors from 'cors';
import type { Express, Request, RequestHandler } from 'express';
import { type AugmentedRequest, rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

import { HEADERS } from '../common/constants/headers.js';
import { AppError } from '../common/errors/app-error.js';
import { REGISTRATION_FLOW_COOKIE } from '../common/security/cookies.js';
import type { AppConfig } from '../config/index.js';

/** Paths exempt from HTTPS enforcement and rate limiting: probes hit the pod directly. */
const PROBE_PATH = /^\/health\//;
export const DOCS_PREFIX = '/docs';
const UNSAFE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const STRICT_API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
/** Swagger UI loads its own scripts and styles from /docs; nothing else. */
const DOCS_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function requestOrigin(request: Request): string | undefined {
  const { origin, referer } = request.headers;
  if (typeof origin === 'string' && origin !== 'null') return origin;
  if (typeof referer === 'string') {
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export interface RateLimitOptions {
  readonly max: number;
  readonly windowMs: number;
  /** Requests for which this limiter does not count. */
  readonly skip?: (request: Request) => boolean;
  /**
   * Counts per this key instead of per client IP. Use it after an authentication preHandler to
   * limit per account, so students behind one school network address do not share a limit.
   */
  readonly key?: (request: Request) => string | undefined;
}

/**
 * Per-client-IP rate limiter that answers with the standard error envelope. The global limit
 * is installed below; sensitive routes (login, OTP) add a stricter one as a `preHandler`:
 *
 *   api.post('/login', { preHandler: createRateLimiter({ max: 5, windowMs: 60_000 }) }, ...)
 *
 * In-memory store: limits are per instance. Use a shared store (Redis) once more than one
 * instance runs (see docs/security.md).
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(options.skip ? { skip: options.skip } : {}),
    ...(options.key
      ? {
          keyGenerator: (request: Request) => options.key?.(request) ?? 'anonymous',
          validate: { keyGeneratorIpFallback: false },
        }
      : {}),
    handler: (request, _response, next) => {
      const resetTime = (request as AugmentedRequest).rateLimit?.resetTime;
      const seconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(options.windowMs / 1000);
      next(new AppError('RATE_LIMITED', { headers: { [HEADERS.RETRY_AFTER]: String(seconds) } }));
    },
  });
}

/**
 * Cross-cutting HTTP security (OWASP Secure Headers, CORS, CSRF and REST Security cheat
 * sheets). Installed before any route, so every response, including errors, is covered.
 */
export function registerSecurity(app: Express, config: AppConfig): void {
  const allowedOrigins: ReadonlySet<string> = new Set(config.security.corsAllowedOrigins);
  const { cookieName, refreshCookieName } = config.security.session;
  const credentialCookies = [cookieName, refreshCookieName, REGISTRATION_FLOW_COOKIE].map(
    (name) => `${name}=`,
  );

  // 1. HTTPS. TLS terminates either in this process (TLS_CERT_FILE) or at a trusted proxy,
  //    in which case `request.protocol` comes from X-Forwarded-Proto (honoured only from
  //    TRUST_PROXY addresses).
  if (config.server.requireHttps) {
    app.use((request, _response, next) => {
      if (request.protocol !== 'https' && !PROBE_PATH.test(request.path)) {
        throw new AppError('HTTPS_REQUIRED');
      }
      next();
    });
  }

  // 2. Secure headers. CSP is set below so the docs UI can have its own policy.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true, preload: false },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use((request, response, next) => {
    if (request.path === DOCS_PREFIX || request.path.startsWith(`${DOCS_PREFIX}/`)) {
      response.setHeader('content-security-policy', DOCS_CSP);
    } else {
      response.setHeader('content-security-policy', STRICT_API_CSP);
      // API responses may carry personal data; never let shared caches keep them. A handler
      // that serves something cacheable overrides this explicitly.
      response.setHeader('cache-control', 'no-store');
    }
    next();
  });

  // 3. CORS: explicit allowlist with credentials (session cookie). Unknown origins get no
  //    CORS headers, so browsers block them from reading responses.
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, origin !== undefined && allowedOrigins.has(origin));
      },
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: [
        'Content-Type',
        'Accept',
        'X-Request-Id',
        // The business operation's id, kept by the browser across related calls (structured logging).
        'X-Correlation-ID',
        // W3C Trace Context from the browser (docs/apm-tracing-metrics-api.md).
        'traceparent',
        'tracestate',
        'Idempotency-Key',
        // A visitor's practice attempt secret (practice-tests module).
        'X-Practice-Token',
        // The exam session of a running attempt (exam-runner module).
        'X-Exam-Session-Id',
        // Non-reversible device hash for the single-exam-session policy (exam-single-session-api.md).
        'X-Device-Fingerprint',
      ],
      exposedHeaders: [
        'X-Trace-Id',
        'X-Request-Id',
        'X-Correlation-ID',
        'Retry-After',
        'Idempotent-Replay',
        // The server-chosen name of a downloaded file (e.g. the My Exams calendar event).
        'Content-Disposition',
      ],
      maxAge: 600,
    }),
  );

  // 4. CSRF for cookie-authenticated requests: a state-changing request that carries the
  //    session, refresh or registration-flow cookie must come from an allowlisted origin. Combined with SameSite=Lax
  //    cookies, this is the OWASP "verify origin with standard headers" defence. Requests
  //    without the cookie (server-to-server, webhooks) are unaffected.
  app.use((request, _response, next) => {
    if (!UNSAFE_METHODS.has(request.method)) {
      next();
      return;
    }
    const cookieHeader = request.headers.cookie;
    const parts = cookieHeader?.split(';').map((part) => part.trim()) ?? [];
    if (!parts.some((part) => credentialCookies.some((prefix) => part.startsWith(prefix)))) {
      next();
      return;
    }
    const origin = requestOrigin(request);
    if (origin === undefined || !allowedOrigins.has(origin)) {
      request.log.warn({ origin }, 'cross-origin state-changing request rejected');
      throw new AppError('ORIGIN_NOT_ALLOWED');
    }
    next();
  });

  // 5. Cookies (`request.signedCookies` are verified with COOKIE_SECRET).
  app.use(cookieParser(config.security.cookieSecret));

  // 6. Global rate limit per client IP. Probes are never throttled.
  app.use(
    createRateLimiter({
      max: config.security.rateLimit.max,
      windowMs: config.security.rateLimit.windowMs,
      skip: (request) => PROBE_PATH.test(request.path),
    }),
  );
}

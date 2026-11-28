import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { HEADERS } from '../common/constants/headers.js';
import { AppError } from '../common/errors/app-error.js';
import type { AppConfig } from '../config/index.js';

/** Paths exempt from HTTPS enforcement: probes hit the pod directly on the private network. */
const PROBE_PATH = /^\/health\//;
export const DOCS_PREFIX = '/docs';
const UNSAFE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const STRICT_API_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function requestOrigin(request: FastifyRequest): string | undefined {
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

/**
 * Cross-cutting HTTP security (OWASP Secure Headers, CORS, CSRF and REST Security cheat
 * sheets). Registered before any route, so every response, including errors, is covered.
 */
export async function registerSecurity(app: FastifyInstance, config: AppConfig): Promise<void> {
  const allowedOrigins: ReadonlySet<string> = new Set(config.security.corsAllowedOrigins);
  const sessionCookie = config.security.session.cookieName;

  // 1. HTTPS. TLS terminates either in this process (TLS_CERT_FILE) or at a trusted proxy,
  //    in which case `request.protocol` comes from X-Forwarded-Proto (honoured only from
  //    TRUST_PROXY addresses).
  if (config.server.requireHttps) {
    app.addHook('onRequest', async (request) => {
      if (request.protocol !== 'https' && !PROBE_PATH.test(request.url)) {
        throw new AppError('HTTPS_REQUIRED');
      }
    });
  }

  // 2. Secure headers. CSP is set below so the docs UI can have its own policy.
  await app.register(helmet, {
    global: true,
    contentSecurityPolicy: false,
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: false },
    referrerPolicy: { policy: 'no-referrer' },
  });
  app.addHook('onSend', async (request, reply) => {
    if (!request.url.startsWith(DOCS_PREFIX)) {
      void reply.header('content-security-policy', STRICT_API_CSP);
      // API responses may carry personal data; never let shared caches keep them.
      if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    }
  });

  // 3. CORS: explicit allowlist with credentials (session cookie). Unknown origins get no
  //    CORS headers, so browsers block them from reading responses.
  await app.register(cors, {
    origin: (origin, callback) => {
      callback(null, origin !== undefined && allowedOrigins.has(origin));
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Accept', 'X-Request-Id', 'Idempotency-Key'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  });

  // 4. CSRF for cookie-authenticated requests: a state-changing request that carries the
  //    session cookie must come from an allowlisted origin. Combined with SameSite=Lax
  //    cookies, this is the OWASP "verify origin with standard headers" defence. Requests
  //    without the cookie (server-to-server, webhooks) are unaffected.
  app.addHook('onRequest', async (request) => {
    if (!UNSAFE_METHODS.has(request.method)) return;
    const cookieHeader = request.headers.cookie;
    if (!cookieHeader?.split(';').some((part) => part.trim().startsWith(`${sessionCookie}=`)))
      return;
    const origin = requestOrigin(request);
    if (origin === undefined || !allowedOrigins.has(origin)) {
      request.log.warn({ origin }, 'cross-origin state-changing request rejected');
      throw new AppError('ORIGIN_NOT_ALLOWED');
    }
  });

  // 5. Cookies (signed with COOKIE_SECRET when `signed: true`).
  await app.register(cookie, { secret: config.security.cookieSecret });

  // 6. Rate limiting per client IP. In-memory store: per-instance limits. Use a shared store
  //    (Redis) once more than one instance runs (see docs/security.md). Sensitive routes
  //    (login, OTP) add stricter per-route limits via `config.rateLimit`.
  await app.register(rateLimit, {
    global: true,
    max: config.security.rateLimit.max,
    timeWindow: config.security.rateLimit.windowMs,
    errorResponseBuilder: (_request, context) =>
      new AppError('RATE_LIMITED', {
        headers: { [HEADERS.RETRY_AFTER]: String(Math.ceil(context.ttl / 1000)) },
      }),
  });
}

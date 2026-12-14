import type { Logger } from 'pino';
import type { ZodType } from 'zod';

import { HEADERS } from '../../common/constants/headers.js';
import { backoffDelayMs, delay } from '../../common/utils/async.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { getCorrelationId } from '../../observability/request-context.js';
import { injectTraceContext, SpanKind, withSpan } from '../../observability/tracing.js';
import { ProviderError, providerErrorKindFromStatus } from '../errors.js';

/**
 * The shared outbound HTTP client. Every provider adapter uses it, so all external calls get
 * the same guarantees:
 *
 * - HTTPS only. Node verifies TLS certificates by default, and the config refuses to start if
 *   `NODE_TLS_REJECT_UNAUTHORIZED=0`. Private CAs are added with `NODE_EXTRA_CA_CERTS`, never
 *   by disabling verification.
 * - A per-attempt timeout, so a slow provider cannot exhaust our resources.
 * - Bounded retries with full-jitter backoff, only for transient failures (network, timeout,
 *   429, 502/503/504) and only for idempotent requests (GET/HEAD/PUT/DELETE, or POST with an
 *   idempotency key). `Retry-After` is honoured up to the backoff cap.
 * - The correlation ID is forwarded as `X-Request-Id`, so a call can be traced end to end.
 * - Logs method, host, path, status, attempt and duration only. Bodies and headers are never
 *   logged because they carry credentials and personal data.
 * - Failures are normalized into `ProviderError`.
 */

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpClientOptions {
  /** Short provider name for logs and errors, e.g. `email`. */
  readonly provider: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly logger: Logger;
  readonly defaultHeaders?: Readonly<Record<string, string>>;
  /** Test seam. Defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Only for local mock servers in tests. Never enable for real providers. */
  readonly allowInsecureHttp?: boolean;
  readonly retryCapMs?: number;
}

export interface HttpRequest<T> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly headers?: Readonly<Record<string, string>>;
  /** Serialized as JSON. */
  readonly body?: unknown;
  /** Sent as `application/x-www-form-urlencoded` instead of `body` (e.g. CAPTCHA siteverify). */
  readonly form?: Readonly<Record<string, string>>;
  /** Makes a POST/PATCH safe to retry and lets the provider de-duplicate it. */
  readonly idempotencyKey?: string;
  /** Validates the JSON response. Strongly recommended: never trust a provider's payload shape. */
  readonly schema?: ZodType<T>;
}

export interface HttpResponse<T> {
  readonly status: number;
  readonly headers: Headers;
  readonly data: T;
}

const RETRYABLE_STATUS: ReadonlySet<number> = new Set([429, 502, 503, 504]);
const IDEMPOTENT_METHODS: ReadonlySet<HttpMethod> = new Set(['GET', 'HEAD', 'PUT', 'DELETE']);

export interface HttpClient {
  request<T = unknown>(request: HttpRequest<T>): Promise<HttpResponse<T>>;
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  const base = new URL(options.baseUrl);
  if (base.protocol !== 'https:' && !options.allowInsecureHttp) {
    throw new Error(`Provider "${options.provider}" base URL must use https://`);
  }
  const rawFetch = options.fetchImpl ?? fetch;
  // Every provider call is a CLIENT span with the W3C trace context forwarded, and is counted and
  // timed per provider (docs/apm-tracing-metrics-api.md). Only the provider name is a label.
  const fetchImpl: typeof fetch = async (input, init) => {
    const startedAt = performance.now();
    let outcome = 'error';
    try {
      const response = await withSpan(
        `http ${options.provider}`,
        { operation: 'integration.request', provider: options.provider, method: init?.method },
        async () =>
          rawFetch(input, {
            ...init,
            headers: {
              ...(init?.headers as Record<string, string> | undefined),
              ...injectTraceContext(),
            },
          }),
        { kind: SpanKind.CLIENT },
      );
      outcome = response.ok ? 'success' : response.status >= 500 ? 'error' : 'client_error';
      return response;
    } finally {
      const metrics = getMetrics();
      metrics.increment(M.integrationRequest, { provider: options.provider, outcome });
      metrics.observe(M.integrationDuration, performance.now() - startedAt, {
        provider: options.provider,
      });
    }
  };
  const log = options.logger.child({ component: 'http-client', provider: options.provider });
  const retryCapMs = options.retryCapMs ?? 5_000;

  function buildUrl(path: string, query: HttpRequest<unknown>['query']): URL {
    const url = new URL(
      path.replace(/^\/+/, ''),
      base.href.endsWith('/') ? base.href : `${base.href}/`,
    );
    if (url.origin !== base.origin)
      throw new Error('Request path must stay on the provider origin');
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url;
  }

  async function parseBody(response: Response): Promise<unknown> {
    if (response.status === 204) return undefined;
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('application/json')) return response.json();
    return response.text();
  }

  return {
    async request<T>(request: HttpRequest<T>): Promise<HttpResponse<T>> {
      const url = buildUrl(request.path, request.query);
      const canRetry =
        IDEMPOTENT_METHODS.has(request.method) || request.idempotencyKey !== undefined;
      const maxAttempts = canRetry ? options.maxRetries + 1 : 1;
      const correlationId = getCorrelationId();

      const headers: Record<string, string> = {
        accept: 'application/json',
        ...options.defaultHeaders,
        ...request.headers,
        ...(correlationId
          ? { [HEADERS.REQUEST_ID]: correlationId, [HEADERS.CORRELATION_ID]: correlationId }
          : {}),
        ...(request.idempotencyKey ? { [HEADERS.IDEMPOTENCY_KEY]: request.idempotencyKey } : {}),
      };
      let body: string | undefined;
      if (request.form !== undefined) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(request.form).toString();
      } else if (request.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(request.body);
      }

      for (let attempt = 1; ; attempt++) {
        const started = performance.now();
        const logFields = { method: request.method, host: url.host, path: url.pathname, attempt };
        let error: ProviderError;
        let retryAfterMs: number | undefined;

        try {
          const response = await fetchImpl(url, {
            method: request.method,
            headers,
            body,
            redirect: 'error',
            signal: AbortSignal.timeout(options.timeoutMs),
          });
          const durationMs = Math.round(performance.now() - started);

          if (response.ok) {
            log.info(
              { ...logFields, status: response.status, durationMs },
              'provider request completed',
            );
            const payload = await parseBody(response);
            if (!request.schema)
              return { status: response.status, headers: response.headers, data: payload as T };
            const parsed = request.schema.safeParse(payload);
            if (!parsed.success) {
              throw new ProviderError(options.provider, 'invalid_response', {
                status: response.status,
                cause: parsed.error,
              });
            }
            return { status: response.status, headers: response.headers, data: parsed.data };
          }

          await response.body?.cancel();
          log.warn(
            { ...logFields, status: response.status, durationMs },
            'provider request failed',
          );
          const kind = RETRYABLE_STATUS.has(response.status)
            ? response.status === 429
              ? 'rate_limited'
              : 'upstream'
            : providerErrorKindFromStatus(response.status);
          error = new ProviderError(options.provider, kind, { status: response.status });
          retryAfterMs = parseRetryAfter(response.headers.get(HEADERS.RETRY_AFTER));
        } catch (caught: unknown) {
          if (caught instanceof ProviderError) throw caught;
          const timedOut = caught instanceof DOMException && caught.name === 'TimeoutError';
          error = new ProviderError(options.provider, timedOut ? 'timeout' : 'network', {
            cause: caught,
          });
          log.warn(
            { ...logFields, kind: error.kind, durationMs: Math.round(performance.now() - started) },
            'provider request error',
          );
        }

        if (!error.retryable || attempt >= maxAttempts) throw error;
        const waitMs = Math.min(
          retryCapMs,
          retryAfterMs ?? backoffDelayMs(attempt, 200, retryCapMs),
        );
        await delay(waitMs);
      }
    },
  };
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

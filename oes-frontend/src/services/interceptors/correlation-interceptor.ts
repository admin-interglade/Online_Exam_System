import { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';

import {
  correlation,
  CORRELATION_HEADER,
  isValidCorrelationId,
  newCorrelationId,
} from '@/services/logger/correlation-scope';
import { describeRequest, type RequestDescription } from '@/services/logger/operations';

/** What the request interceptor learned about a call; the logging interceptor reads it back. */
export interface RequestMeta extends RequestDescription {
  correlationId: string;
  startedAt: number;
  upload: boolean;
}

const metaByRequest = new WeakMap<object, RequestMeta>();

export function requestMeta(config: object | undefined): RequestMeta | undefined {
  return config ? metaByRequest.get(config) : undefined;
}

function isUpload(config: InternalAxiosRequestConfig): boolean {
  return typeof FormData !== 'undefined' && config.data instanceof FormData;
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const getter = (headers as { get?: (key: string) => unknown }).get;
  const value: unknown =
    typeof getter === 'function'
      ? getter.call(headers, name)
      : (headers as Record<string, unknown>)[name.toLowerCase()];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Attaches `X-Correlation-ID` to every API call (backend docs/structured-logging-api.md):
 * the id of the business operation the call belongs to (exam attempt, sign-in, payment), or one
 * shared by the calls of a single user action. Reads the id the server answers with, keeps it
 * for the operation, and ends an operation when its last call has finished.
 */
export function installCorrelationInterceptor(client: AxiosInstance): () => void {
  const requestId = client.interceptors.request.use((config) => {
    const described = describeRequest(config.method, config.url);
    const explicit = headerValue(config.headers, CORRELATION_HEADER);
    let id: string;
    if (explicit && isValidCorrelationId(explicit)) id = explicit;
    else if (described.fresh) id = newCorrelationId();
    else if (described.scope) id = correlation.start(described.scope);
    else id = correlation.resolve();
    config.headers.set(CORRELATION_HEADER, id);
    metaByRequest.set(config, {
      ...described,
      correlationId: id,
      startedAt: Date.now(),
      upload: isUpload(config),
    });
    return config;
  });

  const responseId = client.interceptors.response.use(
    (response) => {
      const meta = requestMeta(response.config);
      const received = headerValue(response.headers, CORRELATION_HEADER);
      if (meta && received) correlation.adopt(meta.correlationId, received);
      correlation.remember(
        received && isValidCorrelationId(received) ? received : (meta?.correlationId ?? ''),
      );
      if (meta) finishOperation(meta, response.data);
      return response;
    },
    (error: unknown) => {
      const config = (error as { config?: object } | null)?.config;
      const meta = requestMeta(config);
      const headers = (error as { response?: { headers?: unknown } } | null)?.response?.headers;
      const received = headerValue(headers, CORRELATION_HEADER);
      if (meta && received) correlation.adopt(meta.correlationId, received);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    },
  );

  return () => {
    client.interceptors.request.eject(requestId);
    client.interceptors.response.eject(responseId);
  };
}

/** Per-operation bookkeeping after a successful call: link the attempt, close finished flows. */
function finishOperation(meta: RequestMeta, body: unknown): void {
  switch (meta.operation) {
    case 'exam.start': {
      const data = (body as { data?: { attemptId?: unknown } } | null)?.data;
      const attemptId = data?.attemptId;
      if (meta.scope && typeof attemptId === 'string') {
        // The attempt keeps the id the start call used, until it is submitted.
        correlation.alias(meta.scope, `attempt:${attemptId}`);
        correlation.end(meta.scope);
      }
      break;
    }
    case 'exam.submit':
      if (meta.scope) correlation.end(meta.scope);
      break;
    case 'auth.login':
    case 'auth.logout':
    case 'auth.password':
      if (meta.scope) correlation.end(meta.scope);
      break;
    case 'payment.verify':
      if (meta.scope) correlation.end(meta.scope);
      break;
    default:
      break;
  }
}

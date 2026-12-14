import { type AxiosInstance } from 'axios';

import { reportApiError } from '@/error-tracking/capture';
import { normalizeApiError } from '@/services/api/api-error';
import { type LogLevel } from '@/services/logger/log-types';
import { logger } from '@/services/logger/logger';

import { requestMeta } from './correlation-interceptor';

/**
 * Logs API calls to the central logger: every failure, and the successes that mark a milestone
 * (sign-in, exam start/resume/submit, payment). Only the route template, method, status, error
 * code, duration and correlation id are logged: never URLs with ids or queries, headers, request
 * bodies or response payloads.
 */
function failureLevel(
  kind: ReturnType<typeof normalizeApiError>['kind'],
  critical: boolean,
  operation: string,
): LogLevel {
  if (kind === 'server') return 'ERROR';
  if (kind === 'network' || kind === 'timeout') return 'WARN';
  // The session probe answers 401 when nobody is signed in: expected, not worth a warning.
  if (kind === 'unauthorized') return operation === 'auth.session' ? 'DEBUG' : 'WARN';
  if (kind === 'forbidden' || kind === 'rateLimited') return 'WARN';
  return critical ? 'WARN' : 'INFO';
}

export function installLoggingInterceptor(client: AxiosInstance): () => void {
  const id = client.interceptors.response.use(
    (response) => {
      const meta = requestMeta(response.config);
      if (meta?.logSuccess) {
        logger.info(`${meta.operation} succeeded`, {
          operation: meta.operation,
          correlationId: meta.correlationId,
          route: meta.route,
          method: (response.config.method ?? 'get').toUpperCase(),
          statusCode: response.status,
          durationMs: Date.now() - meta.startedAt,
          ...(meta.attemptId ? { attemptId: meta.attemptId } : {}),
          ...(meta.examId ? { examId: meta.examId } : {}),
        });
      }
      return response;
    },
    (error: unknown) => {
      const apiError = normalizeApiError(error);
      if (apiError.kind !== 'cancelled') {
        const config = (error as { config?: object } | null)?.config;
        const meta = requestMeta(config);
        const operation = meta?.operation ?? 'api.request';
        // A failed upload is always worth a warning: the user's file did not arrive.
        const level = failureLevel(
          apiError.kind,
          (meta?.critical ?? false) || (meta?.upload ?? false),
          operation,
        );
        const message = meta?.upload
          ? 'File upload failed'
          : meta && meta.operation !== 'api.request'
            ? `${meta.operation} failed`
            : 'API request failed';
        const fields = {
          operation: meta?.upload ? 'upload.failed' : operation,
          correlationId: apiError.correlationId ?? meta?.correlationId,
          requestId: apiError.requestId,
          route: meta?.route,
          method: (apiError.requestLabel?.split(' ')[0] ?? '').toUpperCase() || undefined,
          statusCode: apiError.status,
          durationMs: meta ? Date.now() - meta.startedAt : undefined,
          errorCode: apiError.code ?? apiError.kind,
          attemptId: meta?.attemptId,
          examId: meta?.examId,
        };
        // Central API-error reporting: only server failures and exam-critical network failures.
        reportApiError(apiError, {
          operation: fields.operation,
          route: meta?.route,
          method: fields.method,
          correlationId: fields.correlationId,
          requestId: apiError.requestId,
          critical: (meta?.critical ?? false) || (meta?.upload ?? false),
        });
        if (level === 'ERROR') logger.error(message, fields);
        else if (level === 'WARN') logger.warn(message, fields);
        else if (level === 'INFO') logger.info(message, fields);
        else logger.debug(message, fields);
      }
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    },
  );
  return () => {
    client.interceptors.response.eject(id);
  };
}

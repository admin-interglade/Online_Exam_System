import { type AxiosInstance } from 'axios';

import { type FrontendMonitoring } from '@/services/observability/frontend-monitoring';
import { type TraceContexts, TRACEPARENT_HEADER } from '@/services/observability/tracing';

import { requestMeta } from './correlation-interceptor';

/**
 * Browser telemetry for API calls (backend docs/apm-tracing-metrics-api.md, decision 8):
 *  - sends the W3C `traceparent` header (one trace id per business operation, the one the
 *    OES-115 correlation id names; a new span id for each request);
 *  - records the call's duration and failures by route TEMPLATE, method and status, and the
 *    exam player's timings (question paper load, answer save, answer sync, submission) and file
 *    transfers from the operation the call belongs to.
 * Nothing else leaves the browser: no URLs with ids, no headers, no bodies.
 *
 * Install it BEFORE the correlation interceptor: request interceptors run last-registered
 * first, so the correlation id is already on the request when this one reads it.
 */

/** The exam player's calls, as the `operation` label of `frontend_exam_operation_duration_ms`. */
const EXAM_OPERATIONS: Readonly<Record<string, string>> = {
  'exam.questions.load': 'question_load',
  'exam.answer.save': 'answer_save',
  'exam.answers.sync': 'answer_sync',
  'exam.submit': 'submit',
};

export interface TelemetryInterceptorDeps {
  monitoring: FrontendMonitoring;
  traces: TraceContexts;
  /** False: no `traceparent` header is sent (telemetry switched off). */
  tracing: boolean;
  now?: () => number;
}

function statusOf(error: unknown): string {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' ? String(status) : '0';
}

export function installTelemetryInterceptor(
  client: AxiosInstance,
  deps: TelemetryInterceptorDeps,
): () => void {
  const { monitoring, traces } = deps;
  const now = deps.now ?? (() => Date.now());

  const record = (config: object | undefined, status: string, isError: boolean) => {
    const meta = requestMeta(config);
    if (!meta) return;
    const ms = now() - meta.startedAt;
    const method = ((config as { method?: string }).method ?? 'get').toUpperCase();
    const responseType = (config as { responseType?: string }).responseType;
    // A file transfer is told apart by an `operation` label on its API timing.
    const transfer = meta.upload
      ? 'upload'
      : responseType === 'blob' || responseType === 'arraybuffer'
        ? 'download'
        : undefined;
    const labels = { route: meta.route, method, status, operation: transfer };
    monitoring.duration('frontend_api_request_duration_ms', ms, labels);
    if (isError) monitoring.count('frontend_api_error_total', labels);
    const examOperation = EXAM_OPERATIONS[meta.operation];
    if (examOperation && !isError) {
      monitoring.duration('frontend_exam_operation_duration_ms', ms, { operation: examOperation });
    }
  };

  const requestId = client.interceptors.request.use((config) => {
    if (!deps.tracing) return config;
    const correlationId = config.headers.get('X-Correlation-ID');
    if (typeof correlationId === 'string' && correlationId !== '') {
      config.headers.set(TRACEPARENT_HEADER, traces.header(correlationId));
    }
    return config;
  });

  const responseId = client.interceptors.response.use(
    (response) => {
      record(response.config, String(response.status), false);
      return response;
    },
    (error: unknown) => {
      record((error as { config?: object } | null)?.config, statusOf(error), true);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    },
  );

  return () => {
    client.interceptors.request.eject(requestId);
    client.interceptors.response.eject(responseId);
  };
}

import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import type { RequestHandler } from 'express';

import type { AppDependencies } from '../app.js';
import { M } from '../observability/metric-names.js';
import { getMetrics } from '../observability/metrics.js';
import { operationOf } from '../observability/operations.js';
import { getTracer } from '../observability/tracing.js';

/** `2xx`, `4xx`, `5xx`: the status class used as a histogram label. */
export function statusClass(status: number): string {
  return `${Math.floor(status / 100)}xx`;
}

/**
 * HTTP metrics and the request's server span (docs/apm-tracing-metrics-api.md). One counter,
 * one histogram (milliseconds) and an active-requests gauge per request, all labelled with the
 * route TEMPLATE (never the URL), the method and the status, so a dashboard has the RED metrics
 * (rate, errors, duration) per endpoint without any id in a label.
 *
 * The span continues the caller's W3C `traceparent` (the browser's, a proxy's) or starts a new
 * trace. It is activated later, by `requestContext`, because body parsing drops the async context.
 * Everything here is best effort: a failure in telemetry never reaches the request.
 */
export function metricsMiddleware(deps: AppDependencies): RequestHandler {
  let active = 0;
  const timeoutMs = deps.config.server.requestTimeoutMs;
  const slowMs = deps.config.observability.tracing.slowRequestMs;

  return (request, response, next) => {
    const startedAt = process.hrtime.bigint();
    const metrics = getMetrics();
    active += 1;
    try {
      metrics.gauge(M.httpActive, active);
    } catch {
      // ignored
    }

    let span: ReturnType<ReturnType<typeof getTracer>['startSpan']> | undefined;
    try {
      const parent = propagation.extract(ROOT_CONTEXT, request.headers);
      span = getTracer().startSpan(
        `${request.method} unmatched`,
        {
          kind: SpanKind.SERVER,
          attributes: {
            'http.request.method': request.method,
            'oes.correlation_id': request.correlationId,
            'oes.request_id': request.id,
          },
        },
        parent,
      );
      request.otelSpan = span;
      const spanContext = span.spanContext();
      if (trace.isSpanContextValid(spanContext) && span.isRecording()) {
        response.setHeader('x-trace-id', spanContext.traceId);
      }
    } catch {
      // Tracing off or broken: the request carries on without a span.
    }

    let finished = false;
    response.once('close', () => {
      if (finished) return;
      finished = true;
      active = Math.max(0, active - 1);
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const route = request.routeTemplate ?? 'unmatched';
      const status = response.statusCode;
      const klass = statusClass(status);
      try {
        const method = request.method;
        metrics.gauge(M.httpActive, active);
        metrics.increment(M.httpRequests, { method, route, status: String(status) });
        metrics.observe(M.httpDuration, elapsedMs, { method, route, status_class: klass });
        if (status >= 400) {
          metrics.increment(M.httpErrors, { method, route, status_class: klass });
        }
        if (status === 401 || status === 403) {
          metrics.increment(M.authorizationFailure, { route, status: String(status) });
        }
        if (!response.writableFinished && elapsedMs >= timeoutMs * 0.9) {
          metrics.increment(M.httpTimeouts, { method, route });
        }
      } catch {
        // ignored
      }
      try {
        if (span) {
          const operation = operationOf(request.method, request.routeTemplate);
          span.updateName(`${request.method} ${route}`);
          span.setAttributes({
            'http.route': route,
            'http.response.status_code': status,
            ...(operation ? { operation } : {}),
            ...(elapsedMs >= slowMs ? { 'oes.slow_request': true } : {}),
          });
          if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
          span.end();
        }
      } catch {
        // ignored
      }
    });
    next();
  };
}

/** Runs `fn` with `span` active: for code that starts work outside a request. */
export function runInSpan<T>(span: Parameters<typeof trace.setSpan>[1], fn: () => T): T {
  return context.with(trace.setSpan(context.active(), span), fn);
}

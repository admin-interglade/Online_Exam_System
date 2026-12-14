import { describe, expect, it } from 'vitest';

import {
  CLIENT_BUCKET_BOUNDS_MS,
  clientTelemetryBodySchema,
} from '../../src/modules/telemetry/telemetry.schemas.js';
import {
  ingestClientMetrics,
  normalizeRoute,
  statusClassOf,
} from '../../src/modules/telemetry/telemetry.service.js';
import { M } from '../../src/observability/metric-names.js';
import { PrometheusMetricsRecorder } from '../../src/observability/prometheus-metrics.js';

const buckets = (...counts: number[]) => [
  ...counts,
  ...new Array<number>(CLIENT_BUCKET_BOUNDS_MS.length + 1 - counts.length).fill(0),
];

describe('client telemetry', () => {
  it('accepts the browser wire format', () => {
    const body = {
      metrics: [
        {
          name: 'frontend_api_request_duration_ms',
          labels: {
            route: '/api/v1/student/exam-attempts/:attemptId/questions',
            method: 'GET',
            status: '200',
          },
          count: 3,
          sum: 420,
          buckets: buckets(0, 1, 2),
        },
        { name: 'frontend_js_error_total', labels: { operation: 'error' }, count: 1 },
      ],
    };
    expect(clientTelemetryBodySchema.safeParse(body).success).toBe(true);
  });

  it('refuses unknown metrics, unknown labels, ids and oversized batches', () => {
    const base = { name: 'frontend_page_load_duration_ms', count: 1 };
    const parse = (metrics: unknown[]) => clientTelemetryBodySchema.safeParse({ metrics }).success;
    expect(parse([{ ...base, name: 'some_other_metric' }])).toBe(false);
    expect(parse([{ ...base, labels: { userId: 'usr_1' } }])).toBe(false);
    expect(parse([{ ...base, labels: { attemptId: 'att_1' } }])).toBe(false);
    expect(parse([{ ...base, labels: { route: 'has space' } }])).toBe(false);
    expect(parse([{ ...base, labels: { status: '99' } }])).toBe(false);
    expect(parse([{ ...base, buckets: [1, 2] }])).toBe(false);
    expect(parse([{ ...base, count: -1 }])).toBe(false);
    expect(parse([])).toBe(false);
    expect(parse(Array.from({ length: 51 }, () => base))).toBe(false);
    expect(clientTelemetryBodySchema.safeParse({ metrics: [base], extra: true }).success).toBe(
      false,
    );
  });

  it('normalizes routes and status classes', () => {
    expect(normalizeRoute('/api/v1/x/8c1b4c7e-5f4d-4a43-9a52-0d3f1b9f2a11/answers')).toBe(
      '/api/v1/x/:id/answers',
    );
    expect(normalizeRoute('/api/v1/users/123456')).toBe('/api/v1/users/:id');
    expect(normalizeRoute('/api/v1/health?token=abc')).toBe('/api/v1/health');
    expect(statusClassOf('404')).toBe('4xx');
    expect(statusClassOf('2xx')).toBe('2xx');
  });

  it('turns counts and buckets into metrics without keeping extra labels', async () => {
    const metrics = new PrometheusMetricsRecorder({
      service: 'oes-api',
      environment: 'test',
      defaultMetrics: false,
    });
    const accepted = ingestClientMetrics(metrics, [
      {
        name: M.frontendApiDuration,
        labels: {
          route: '/api/v1/x/8c1b4c7e-5f4d-4a43-9a52-0d3f1b9f2a11',
          method: 'GET',
          status: '503',
        },
        count: 3,
        buckets: buckets(1, 0, 2),
      },
      { name: M.frontendJsError, labels: { operation: 'unhandledrejection' }, count: 4 },
      {
        name: M.frontendApiError,
        labels: { route: '/a', method: 'POST', status: '500' },
        count: 2,
      },
    ]);
    expect(accepted).toBe(3);
    const text = await metrics.render();
    expect(text).toMatch(
      /frontend_api_request_duration_ms_count\{[^}]*route="\/api\/v1\/x\/:id"[^}]*status="5xx"[^}]*\} 3/,
    );
    expect(text).toMatch(/frontend_js_error_total\{[^}]*operation="unhandledrejection"[^}]*\} 4/);
    expect(text).toMatch(/frontend_api_error_total\{[^}]*status="500"[^}]*\} 2/);
    expect(text).not.toContain('8c1b4c7e');
  });

  it('bounds the work one request can create', async () => {
    const metrics = new PrometheusMetricsRecorder({
      service: 'oes-api',
      environment: 'test',
      defaultMetrics: false,
    });
    const heavy = Array.from({ length: 50 }, () => ({
      name: M.frontendPageLoad,
      labels: { route: '/x' },
      count: 90_000,
      buckets: [10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000],
    }));
    ingestClientMetrics(metrics, heavy);
    const text = await metrics.render();
    const count = /frontend_page_load_duration_ms_count\{[^}]*\} (\d+)/.exec(text);
    expect(Number(count?.[1])).toBeLessThanOrEqual(10_000);
  });
});

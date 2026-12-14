import axios, { type AxiosAdapter, AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { correlation } from '@/services/logger/correlation-scope';
import { FrontendMonitoring } from '@/services/observability/frontend-monitoring';
import { parseTraceparent, TraceContexts } from '@/services/observability/tracing';

import { installCorrelationInterceptor } from './correlation-interceptor';
import { installTelemetryInterceptor } from './telemetry-interceptor';

const ATTEMPT = '0a1b2c3d-1111-2222-3333-444455556666';

function setup(status = 200, tracing = true) {
  const seen: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = (config) => {
    seen.push(config);
    const response = { data: {}, status, statusText: '', headers: {}, config };
    if (status >= 400) {
      return Promise.reject(new AxiosError('failed', 'ERR_BAD_RESPONSE', config, null, response));
    }
    return Promise.resolve(response);
  };
  const client = axios.create({ adapter });
  const monitoring = new FrontendMonitoring({ url: 'https://x.example/telemetry', send: vi.fn() });
  const traces = new TraceContexts(() => 1);
  // The order the app uses: telemetry first, so correlation's request handler runs before it.
  installTelemetryInterceptor(client, { monitoring, traces, tracing });
  installCorrelationInterceptor(client);
  return { client, seen, monitoring, traces };
}

const trace = (config: InternalAxiosRequestConfig | undefined) =>
  parseTraceparent(String(config?.headers.get('traceparent')));

describe('telemetry interceptor', () => {
  beforeEach(() => {
    correlation.reset();
  });

  it('sends a valid traceparent and keeps one trace for the calls of an exam attempt', async () => {
    const { client, seen } = setup();
    await client.get(`/student/exam-attempts/${ATTEMPT}/questions`);
    await client.put(`/student/exam-attempts/${ATTEMPT}/answers/q1`, {});
    const first = trace(seen[0]);
    const second = trace(seen[1]);
    expect(first).not.toBeNull();
    expect(first?.traceId).toBe(second?.traceId);
    expect(first?.spanId).not.toBe(second?.spanId);
  });

  it('gives each answer-sync batch its own trace', async () => {
    const { client, seen } = setup();
    await client.post(`/student/exam-attempts/${ATTEMPT}/answers/sync`, {});
    await client.post(`/student/exam-attempts/${ATTEMPT}/answers/sync`, {});
    expect(trace(seen[0])?.traceId).not.toBe(trace(seen[1])?.traceId);
  });

  it('sends no traceparent when tracing is off', async () => {
    const { client, seen } = setup(200, false);
    await client.get('/auth/me');
    expect(seen[0]?.headers.get('traceparent')).toBeFalsy();
  });

  it('records the duration by route template and the exam player timings', async () => {
    const { client, monitoring } = setup();
    await client.get(`/student/exam-attempts/${ATTEMPT}/questions`);
    await client.put(`/student/exam-attempts/${ATTEMPT}/answers/q1`, {});
    const drained = monitoring.aggregator.drain();
    const names = drained.map((metric) => metric.name);
    expect(names).toContain('frontend_api_request_duration_ms');
    expect(names).toContain('frontend_exam_operation_duration_ms');
    const operations = drained
      .filter((metric) => metric.name === 'frontend_exam_operation_duration_ms')
      .map((metric) => metric.labels?.operation)
      .sort();
    expect(operations).toEqual(['answer_save', 'question_load']);
    const api = drained.find((metric) => metric.name === 'frontend_api_request_duration_ms');
    expect(api?.labels?.route).toBe('/student/exam-attempts/:id/questions');
    expect(JSON.stringify(drained)).not.toContain(ATTEMPT);
  });

  it('counts failures with the status and records the duration', async () => {
    const { client, monitoring } = setup(500);
    await expect(client.post(`/student/exam-attempts/${ATTEMPT}/submit`, {})).rejects.toThrow();
    const drained = monitoring.aggregator.drain();
    const errors = drained.find((metric) => metric.name === 'frontend_api_error_total');
    expect(errors?.count).toBe(1);
    expect(errors?.labels).toMatchObject({ method: 'POST', status: '500' });
    // A failed submit is not a submission latency sample.
    expect(drained.map((metric) => metric.name)).not.toContain(
      'frontend_exam_operation_duration_ms',
    );
  });

  it('measures file uploads and downloads', async () => {
    const { client, monitoring } = setup();
    const form = new FormData();
    form.append('file', new Blob(['x']), 'x.txt');
    await client.post('/school/bulk-uploads', form);
    await client.get('/student/results/export', { responseType: 'blob' });
    const transfers = monitoring.aggregator
      .drain()
      .filter((metric) => metric.labels?.operation !== undefined)
      .map((metric) => metric.labels?.operation)
      .sort();
    expect(transfers).toEqual(['download', 'upload']);
  });
});

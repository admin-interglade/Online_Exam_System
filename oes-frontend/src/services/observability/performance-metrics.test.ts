import { describe, expect, it } from 'vitest';

import {
  BUCKET_BOUNDS_MS,
  cleanLabels,
  MetricsAggregator,
  safeLabelValue,
  toRequestBodies,
} from './performance-metrics';

describe('label privacy', () => {
  it('keeps route templates, methods and status codes', () => {
    expect(
      cleanLabels({
        route: '/student/exam-attempts/:id/answers/:id',
        method: 'PUT',
        status: '200',
      }),
    ).toEqual({ route: '/student/exam-attempts/:id/answers/:id', method: 'PUT', status: '200' });
  });

  it('drops labels that are not allow-listed', () => {
    const cleaned = cleanLabels({
      route: '/a',
      userId: 'u1',
      attemptId: 'a1',
      email: 'x@y.z',
    });
    expect(cleaned).toEqual({ route: '/a' });
  });

  it('drops values that look like identifiers or carry odd characters', () => {
    expect(safeLabelValue('0a1b2c3d-1111-2222-3333-444455556666')).toBeUndefined();
    expect(safeLabelValue('/student/exams/0a1b2c3d-1111-2222-3333-444455556666/start')).toBe(
      undefined,
    );
    expect(safeLabelValue('abcdefghijklmnopqrstuvwxyz0123456789')).toBeUndefined();
    expect(safeLabelValue('a b')).toBeUndefined();
    expect(safeLabelValue('<script>')).toBeUndefined();
    expect(safeLabelValue('student@example.org')).toBeUndefined();
    expect(safeLabelValue('x'.repeat(200))).toBeUndefined();
    expect(safeLabelValue('')).toBeUndefined();
  });
});

describe('MetricsAggregator', () => {
  it('counts, sums and buckets durations per label set', () => {
    const aggregator = new MetricsAggregator();
    aggregator.record('frontend_api_request_duration_ms', 40, { route: '/x', status: '200' });
    aggregator.record('frontend_api_request_duration_ms', 300, { route: '/x', status: '200' });
    aggregator.record('frontend_api_request_duration_ms', 30_000, { route: '/x', status: '200' });
    aggregator.record('frontend_api_request_duration_ms', 10, { route: '/y', status: '200' });
    const drained = aggregator.drain();
    expect(drained).toHaveLength(2);
    const x = drained.find((metric) => metric.labels?.route === '/x');
    expect(x?.count).toBe(3);
    expect(x?.sum).toBe(30_340);
    expect(x?.buckets).toHaveLength(BUCKET_BOUNDS_MS.length + 1);
    expect(x?.buckets?.[0]).toBe(1); // 40 ms <= 50
    expect(x?.buckets?.[3]).toBe(1); // 300 ms <= 500
    expect(x?.buckets?.[BUCKET_BOUNDS_MS.length]).toBe(1); // above the last bound
  });

  it('counters carry only a count', () => {
    const aggregator = new MetricsAggregator();
    aggregator.increment('frontend_js_error_total', { operation: 'error' });
    aggregator.increment('frontend_js_error_total', { operation: 'error' });
    expect(aggregator.drain()).toEqual([
      { name: 'frontend_js_error_total', labels: { operation: 'error' }, count: 2 },
    ]);
  });

  it('starts clean after a drain and ignores invalid durations', () => {
    const aggregator = new MetricsAggregator();
    aggregator.record('frontend_route_change_duration_ms', Number.NaN);
    aggregator.record('frontend_route_change_duration_ms', -5);
    expect(aggregator.isEmpty).toBe(true);
    aggregator.record('frontend_route_change_duration_ms', 5);
    aggregator.drain();
    expect(aggregator.isEmpty).toBe(true);
  });

  it('is bounded: new series are dropped past the limit', () => {
    const aggregator = new MetricsAggregator();
    for (let index = 0; index < 400; index += 1) {
      aggregator.record('frontend_api_request_duration_ms', 1, { route: `/r${String(index)}` });
    }
    expect(aggregator.size).toBeLessThanOrEqual(150);
    expect(aggregator.dropped).toBeGreaterThan(0);
  });
});

describe('toRequestBodies', () => {
  it('splits into bodies under the size and metric limits', () => {
    const aggregator = new MetricsAggregator();
    for (let index = 0; index < 120; index += 1) {
      aggregator.record('frontend_api_request_duration_ms', 5, {
        route: `/route/${String(index)}`,
      });
    }
    const bodies = toRequestBodies(aggregator.drain(), 3_000, 50);
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) {
      expect(body.length).toBeLessThanOrEqual(3_000);
      const parsed = JSON.parse(body) as { metrics: unknown[] };
      expect(parsed.metrics.length).toBeLessThanOrEqual(50);
    }
  });

  it('produces nothing for nothing', () => {
    expect(toRequestBodies([])).toEqual([]);
  });
});

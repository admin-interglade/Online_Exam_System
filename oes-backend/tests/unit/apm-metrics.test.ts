import { describe, expect, it } from 'vitest';

import { dbErrorClass, sqlOperation } from '../../src/database/db-instrumentation.js';
import { HealthRegistry } from '../../src/observability/health.js';
import { LEGACY_ALIASES, METRIC_CATALOG } from '../../src/observability/metric-catalog.js';
import { M } from '../../src/observability/metric-names.js';
import { buildAllowList, ipAllowed } from '../../src/observability/metrics-endpoint.js';
import {
  cleanLabelValue,
  PrometheusMetricsRecorder,
} from '../../src/observability/prometheus-metrics.js';

/**
 * Prometheus metrics (docs/apm-tracing-metrics-api.md): the contract names exist, labels are
 * allow-listed and id-free, legacy `oes_*` names feed the contract metrics, and the registry
 * stays bounded whatever a caller passes.
 */
const recorder = () =>
  new PrometheusMetricsRecorder({ service: 'oes-api', environment: 'test', defaultMetrics: false });

describe('metric catalog', () => {
  it('defines every name of the contract exactly once', () => {
    const defined = METRIC_CATALOG.map((definition) => definition.name);
    expect(new Set(defined).size).toBe(defined.length);
    for (const name of Object.values(M)) expect(defined).toContain(name);
  });

  it('uses the names the ticket lists', () => {
    for (const name of [
      'http_requests_total',
      'http_request_errors_total',
      'http_request_duration_ms',
      'http_request_active',
      'exam_start_total',
      'exam_submission_total',
      'exam_auto_submission_total',
      'exam_resume_total',
      'exam_answer_save_total',
      'exam_answer_sync_total',
      'exam_answer_sync_failure_total',
      'exam_proctor_event_total',
      'exam_snapshot_upload_total',
      'exam_snapshot_processing_total',
      'db_query_duration_ms',
      'db_connections_active',
      'db_connections_idle',
      'db_pool_wait_time_ms',
      'db_transaction_duration_ms',
      'db_lock_wait_total',
      'payment_attempt_total',
      'payment_success_total',
      'payment_failure_total',
      'payment_pending_total',
      'payment_refund_total',
    ]) {
      expect(Object.values(M)).toContain(name);
    }
  });

  it('never declares an id-like label', () => {
    const forbidden = /(^|_)(user|student|attempt|exam|session|email|token)_?id$|^id$|^email$|^ip$/;
    for (const definition of METRIC_CATALOG) {
      for (const label of definition.labels) expect(label).not.toMatch(forbidden);
    }
  });

  it('feeds every legacy alias into a metric that exists', () => {
    const defined = new Set(METRIC_CATALOG.map((definition) => definition.name));
    for (const [legacy, mapper] of Object.entries(LEGACY_ALIASES)) {
      const targets = mapper({ queue: 'notifications', outcome: 'hit', state: 'ready' });
      for (const target of targets) {
        expect(defined.has(target.name), `${legacy} -> ${target.name}`).toBe(true);
      }
    }
  });
});

describe('PrometheusMetricsRecorder', () => {
  it('renders counters and histograms with the service and environment labels', async () => {
    const metrics = recorder();
    metrics.increment(M.httpRequests, { method: 'GET', route: '/api/v1/x/:id', status: '200' });
    metrics.observe(M.httpDuration, 42, {
      method: 'GET',
      route: '/api/v1/x/:id',
      status_class: '2xx',
    });
    const text = await metrics.render();
    expect(text).toContain(
      'http_requests_total{method="GET",route="/api/v1/x/:id",status="200",service="oes-api",environment="test"} 1',
    );
    expect(text).toMatch(/http_request_duration_ms_bucket\{[^}]*le="50"[^}]*\} 1/);
    expect(text).toMatch(/http_request_duration_ms_bucket\{[^}]*le="\+Inf"[^}]*\} 1/);
    expect(text).toMatch(/http_request_duration_ms_sum\{[^}]*\} 42/);
  });

  it('drops labels the metric does not declare', async () => {
    const metrics = recorder();
    metrics.increment(M.examStart, { level: 'LEVEL_1', userId: 'usr_1', attemptId: 'att_1' });
    const text = await metrics.render();
    expect(text).toContain('exam_start_total{level="LEVEL_1"');
    expect(text).not.toContain('usr_1');
    expect(text).not.toContain('att_1');
    expect(metrics.droppedLabelCount).toBe(2);
  });

  it('replaces id-like label values', async () => {
    const metrics = recorder();
    metrics.increment(M.httpRequests, {
      method: 'GET',
      route: '8c1b4c7e-5f4d-4a43-9a52-0d3f1b9f2a11',
      status: '200',
    });
    metrics.increment(M.httpRequests, { method: 'GET', route: '123456789012', status: '200' });
    const text = await metrics.render();
    expect(text).not.toContain('8c1b4c7e');
    expect(text).not.toContain('123456789012');
    expect(text).toContain('route="invalid"');
    expect(cleanLabelValue('/api/v1/health')).toBe('/api/v1/health');
    expect(cleanLabelValue('x'.repeat(200))).toBe('invalid');
  });

  it('bounds the number of series of one metric', async () => {
    const metrics = recorder();
    for (let index = 0; index < 2_500; index += 1) {
      metrics.increment(M.httpRequests, { method: 'GET', route: `/r/${index}`, status: '200' });
    }
    const text = await metrics.render();
    const series = text.split('\n').filter((line) => line.startsWith('http_requests_total{'));
    expect(series.length).toBeLessThanOrEqual(2_000);
  });

  it('feeds the contract queue and cache metrics from the legacy names', async () => {
    const metrics = recorder();
    metrics.increment('oes_queue_messages_consumed_total', {
      queue: 'evaluation',
      type: 'job.available',
      outcome: 'retried',
    });
    metrics.increment('oes_queue_messages_consumed_total', {
      queue: 'evaluation',
      type: 'job.available',
      outcome: 'dead_lettered',
    });
    metrics.observe('oes_queue_processing_duration_seconds', 0.25, {
      queue: 'evaluation',
      type: 'job.available',
      outcome: 'acked',
    });
    metrics.increment('oes_cache_operations_total', { category: 'exam-config', outcome: 'hit' }, 3);
    metrics.increment('oes_cache_operations_total', { category: 'exam-config', outcome: 'miss' });
    metrics.gauge('oes_queue_depth', 7, { queue: 'evaluation', state: 'ready' });
    const text = await metrics.render();
    expect(text).toContain('queue_retry_total{queue="evaluation"');
    expect(text).toContain('queue_failed_total{queue="evaluation"');
    expect(text).toMatch(/queue_processing_duration_ms_sum\{[^}]*queue="evaluation"[^}]*\} 250/);
    expect(text).toContain('cache_hits_total{category="exam-config"');
    expect(text).toContain('cache_misses_total{category="exam-config"');
    expect(text).toMatch(/queue_depth\{queue="evaluation",state="ready"[^}]*\} 7/);
    // The legacy name is still exported, as the existing documentation says.
    expect(text).toContain('oes_queue_depth');
  });

  it('runs collectors when rendering and survives a failing one', async () => {
    const metrics = recorder();
    metrics.addCollector(() => {
      metrics.gauge(M.examActiveStudents, 12);
    });
    metrics.addCollector(() => {
      throw new Error('database unavailable');
    });
    const text = await metrics.render();
    expect(text).toMatch(/exam_active_students\{[^}]*\} 12/);
  });

  it('never throws into the caller', () => {
    const metrics = recorder();
    expect(() => {
      metrics.increment(M.httpRequests, undefined);
      metrics.observe(M.httpDuration, Number.NaN);
      metrics.gauge(M.httpActive, Number.POSITIVE_INFINITY);
      metrics.increment('not_a_known_metric', { a: 'b' });
      metrics.observe(M.httpRequests, 5);
    }).not.toThrow();
  });
});

describe('database instrumentation helpers', () => {
  it('names the operation without keeping the SQL text', () => {
    expect(sqlOperation('select * from users where email = $1')).toBe('select');
    expect(sqlOperation('  INSERT INTO t values ($1)')).toBe('insert');
    expect(sqlOperation('update t set a = $1')).toBe('update');
    expect(sqlOperation('delete from t')).toBe('delete');
    expect(sqlOperation('with x as (select 1) select * from x')).toBe('select');
    expect(sqlOperation('with x as (select 1) insert into t select * from x')).toBe('write');
    expect(sqlOperation('begin')).toBe('other');
    expect(sqlOperation(undefined)).toBe('other');
  });

  it('classifies lock, deadlock and timeout errors by code', () => {
    expect(dbErrorClass({ code: '40P01' })).toBe('deadlock');
    expect(dbErrorClass({ code: '55P03' })).toBe('lock');
    expect(dbErrorClass({ code: '57014' })).toBe('timeout');
    expect(dbErrorClass(new Error('x'))).toBe('other');
  });
});

describe('metrics endpoint access list', () => {
  it('matches addresses and CIDR ranges, including IPv4-mapped IPv6', () => {
    const list = buildAllowList(['10.0.0.0/8', '192.168.1.5', 'not-an-address']);
    expect(ipAllowed('10.4.5.6', list)).toBe(true);
    expect(ipAllowed('::ffff:10.4.5.6', list)).toBe(true);
    expect(ipAllowed('192.168.1.5', list)).toBe(true);
    expect(ipAllowed('192.168.1.6', list)).toBe(false);
    expect(ipAllowed('8.8.8.8', list)).toBe(false);
    expect(ipAllowed(undefined, list)).toBe(false);
    expect(ipAllowed('garbage', list)).toBe(false);
  });
});

describe('readiness cache', () => {
  it('reuses the last report for the cache window and answers shutdown at once', async () => {
    let calls = 0;
    const health = new HealthRegistry(undefined, 60_000);
    health.register({
      name: 'database',
      critical: true,
      check: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await health.readiness();
    await health.readiness();
    expect(calls).toBe(1);
    health.markShuttingDown();
    expect((await health.readiness()).status).toBe('unavailable');
    expect(calls).toBe(2);
  });

  it('does not cache by default', async () => {
    let calls = 0;
    const health = new HealthRegistry();
    health.register({
      name: 'database',
      critical: true,
      check: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await health.readiness();
    await health.readiness();
    expect(calls).toBe(2);
  });
});

import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLogger } from '../../src/observability/logger.js';
import { safeSpanAttributes } from '../../src/observability/span-attributes.js';
import {
  currentTraceIds,
  extractTraceContext,
  injectTraceContext,
  linkFrom,
  withSpan,
} from '../../src/observability/tracing.js';
import { startTracing, type TracingHandle } from '../../src/observability/tracing-sdk.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * Tracing (docs/apm-tracing-metrics-api.md): spans through the facade, W3C Trace Context in and
 * out, the allow-list on span attributes, and traceId/spanId on log lines.
 */
const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/;

describe('span attributes', () => {
  it('keeps only allow-listed attributes and sanitizes values', () => {
    const safe = safeSpanAttributes({
      operation: 'exam.start',
      route: '/api/v1/student/exams/:examId/start',
      userId: 'usr_1',
      email: 'student@example.com',
      answer: 'B',
      questionText: 'What is 2 + 2?',
      provider: 'razorpay',
      queue: 'Bearer abcdefghijklmnop.qrstuvwxyz',
      retry_count: 2,
      nothing: undefined,
    });
    expect(Object.keys(safe).sort()).toEqual([
      'operation',
      'provider',
      'queue',
      'retry_count',
      'route',
    ]);
    expect(String(safe.queue)).not.toContain('abcdefghijklmnop');
    expect(JSON.stringify(safe)).not.toContain('student@example.com');
  });
});

describe('tracing', () => {
  let exporter: InMemorySpanExporter;
  let handle: TracingHandle;

  beforeEach(() => {
    exporter = new InMemorySpanExporter();
    handle = startTracing({
      serviceName: 'oes-api',
      environment: 'test',
      version: '0.0.0-test',
      endpoint: null,
      sampleRatio: 1,
      exporter,
    });
  });
  afterEach(async () => {
    await handle.shutdown();
  });

  const finished = (): ReadableSpan[] => exporter.getFinishedSpans();

  it('records a child span with only allowed attributes', async () => {
    await withSpan(
      'exam.answer.save',
      { operation: 'exam.answer.save', userId: 'usr_1', answer: 'C' },
      () => 'ok',
    );
    const [span] = finished();
    expect(span?.name).toBe('exam.answer.save');
    expect(span?.attributes).toEqual({ operation: 'exam.answer.save' });
  });

  it('nests spans under the active one', async () => {
    await withSpan('parent', {}, async () => {
      await withSpan('child', {}, () => 'ok');
    });
    const child = finished().find((span) => span.name === 'child');
    const parent = finished().find((span) => span.name === 'parent');
    expect(child?.parentSpanContext?.spanId).toBe(parent?.spanContext().spanId);
    expect(child?.spanContext().traceId).toBe(parent?.spanContext().traceId);
  });

  it('marks a failed span and rethrows the same error', async () => {
    const failure = new Error('boom password=hunter2secret');
    await expect(
      withSpan('exam.submit', {}, () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    const [span] = finished();
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.attributes['error.type']).toBe('Error');
    expect(JSON.stringify(span?.status)).not.toContain('hunter2secret');
    expect(span?.events).toHaveLength(0);
  });

  it('injects and extracts W3C trace context', async () => {
    let carrier = {};
    let traceId = '';
    await withSpan('producer', {}, () => {
      carrier = injectTraceContext();
      traceId = currentTraceIds()?.traceId ?? '';
    });
    expect((carrier as { traceparent?: string }).traceparent).toMatch(TRACEPARENT);
    expect((carrier as { traceparent: string }).traceparent).toContain(traceId);
    const remote = trace.getSpanContext(extractTraceContext(carrier));
    expect(remote?.traceId).toBe(traceId);
    expect(remote?.isRemote).toBe(true);
    expect(linkFrom(carrier)).toHaveLength(1);
    expect(linkFrom({ traceparent: 'not-a-traceparent' })).toHaveLength(0);
    expect(linkFrom(undefined)).toHaveLength(0);
  });

  it('continues a trace from a consumer span (producer to worker)', async () => {
    let carrier = {};
    await withSpan('request', {}, () => {
      carrier = injectTraceContext();
    });
    await withSpan('queue notifications process', { queue: 'notifications' }, () => 'ok', {
      kind: SpanKind.CONSUMER,
      parent: extractTraceContext(carrier),
    });
    const request = finished().find((span) => span.name === 'request');
    const consumer = finished().find((span) => span.name.startsWith('queue '));
    expect(consumer?.kind).toBe(SpanKind.CONSUMER);
    expect(consumer?.spanContext().traceId).toBe(request?.spanContext().traceId);
    expect(consumer?.parentSpanContext?.spanId).toBe(request?.spanContext().spanId);
  });

  it('adds traceId and spanId to log lines inside a span, and not outside', async () => {
    const lines: Record<string, unknown>[] = [];
    const logger = createLogger(testConfig({ LOG_LEVEL: 'info' }), {
      write(chunk: string) {
        lines.push(JSON.parse(chunk) as Record<string, unknown>);
      },
    });
    logger.info('outside');
    let ids: { traceId: string; spanId: string } | undefined;
    await withSpan('with-logs', {}, () => {
      ids = currentTraceIds();
      logger.info('inside');
    });
    expect(lines[0]).not.toHaveProperty('traceId');
    expect(lines[1]).toMatchObject({ traceId: ids?.traceId, spanId: ids?.spanId });
    // Unused: keeps the import honest for the quiet logger used elsewhere.
    expect(pino({ level: 'silent' })).toBeDefined();
  });
});

describe('tracing off', () => {
  it('costs nothing and produces no ids', async () => {
    expect(currentTraceIds()).toBeUndefined();
    expect(injectTraceContext()).toEqual({});
    expect(await withSpan('noop', { operation: 'x' }, () => 7)).toBe(7);
  });
});

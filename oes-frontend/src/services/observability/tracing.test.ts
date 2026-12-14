import { describe, expect, it } from 'vitest';

import {
  formatTraceparent,
  newSpanId,
  newTraceId,
  parseTraceparent,
  sampleRatioFrom,
  TraceContexts,
  TRACEPARENT_PATTERN,
} from './tracing';

describe('traceparent', () => {
  it('has the W3C format with a non-zero trace and span id', () => {
    const header = formatTraceparent(newTraceId(), newSpanId(), true);
    expect(header).toMatch(TRACEPARENT_PATTERN);
    expect(header.endsWith('-01')).toBe(true);
    expect(formatTraceparent(newTraceId(), newSpanId(), false).endsWith('-00')).toBe(true);
  });

  it('parses its own output and rejects malformed or all-zero values', () => {
    const traceId = newTraceId();
    const spanId = newSpanId();
    expect(parseTraceparent(formatTraceparent(traceId, spanId, true))).toEqual({
      traceId,
      spanId,
      sampled: true,
    });
    expect(parseTraceparent('nope')).toBeNull();
    expect(parseTraceparent(`00-${'0'.repeat(32)}-${'a'.repeat(16)}-01`)).toBeNull();
    expect(parseTraceparent(`00-${'a'.repeat(32)}-${'0'.repeat(16)}-01`)).toBeNull();
    expect(parseTraceparent(`00-${'A'.repeat(32)}-${'a'.repeat(16)}-01`)).toBeNull();
  });

  it('reads the sample ratio, falling back for anything out of range', () => {
    expect(sampleRatioFrom(undefined)).toBe(0.1);
    expect(sampleRatioFrom('')).toBe(0.1);
    expect(sampleRatioFrom('0.5')).toBe(0.5);
    expect(sampleRatioFrom('0')).toBe(0);
    expect(sampleRatioFrom('1')).toBe(1);
    expect(sampleRatioFrom('2')).toBe(0.1);
    expect(sampleRatioFrom('abc')).toBe(0.1);
    expect(sampleRatioFrom('-1', 0.3)).toBe(0.3);
  });
});

describe('TraceContexts', () => {
  it('keeps one trace id per business operation and a new span id per request', () => {
    const contexts = new TraceContexts(() => 1);
    const first = contexts.header('cor_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    const second = contexts.header('cor_aaaaaaaaaaaaaaaaaaaaaaaaaa');
    const other = contexts.header('cor_bbbbbbbbbbbbbbbbbbbbbbbbbb');
    const a = parseTraceparent(first);
    const b = parseTraceparent(second);
    const c = parseTraceparent(other);
    expect(a?.traceId).toBe(b?.traceId);
    expect(a?.spanId).not.toBe(b?.spanId);
    expect(c?.traceId).not.toBe(a?.traceId);
    expect(contexts.traceIdOf('cor_aaaaaaaaaaaaaaaaaaaaaaaaaa')).toBe(a?.traceId);
  });

  it('samples a trace once, by the ratio', () => {
    const always = new TraceContexts(
      () => 0.5,
      () => 0.1,
    );
    const never = new TraceContexts(
      () => 0.5,
      () => 0.9,
    );
    expect(always.forOperation('cor_1').sampled).toBe(true);
    expect(never.forOperation('cor_1').sampled).toBe(false);
    // The decision is made once per trace.
    expect(never.forOperation('cor_1').sampled).toBe(false);
    expect(parseTraceparent(always.header('cor_1'))?.sampled).toBe(true);
    expect(parseTraceparent(never.header('cor_1'))?.sampled).toBe(false);
  });

  it('forgets old traces so memory stays bounded', () => {
    let clock = 0;
    const contexts = new TraceContexts(
      () => 1,
      () => 0,
      () => clock,
    );
    for (let index = 0; index < 400; index += 1) {
      clock += 60_000;
      contexts.forOperation(`cor_${String(index)}xxxxxxxx`);
    }
    expect(contexts.size).toBeLessThanOrEqual(200);
  });
});

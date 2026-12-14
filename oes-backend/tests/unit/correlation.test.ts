import { describe, expect, it } from 'vitest';

import {
  isValidCorrelationId,
  newCorrelationId,
  newRequestId,
  resolveCorrelationId,
  resolveRequestId,
} from '../../src/observability/correlation.js';

describe('correlation ids', () => {
  it('generates prefixed, unique, time-sortable ids', () => {
    const correlation = newCorrelationId();
    const request = newRequestId();
    expect(correlation).toMatch(/^cor_[0-9a-hjkmnp-tv-z]{26}$/);
    expect(request).toMatch(/^req_[0-9a-hjkmnp-tv-z]{26}$/);
    const many = new Set(Array.from({ length: 2_000 }, () => newCorrelationId()));
    expect(many.size).toBe(2_000);
    const earlier = newCorrelationId();
    const later = (() => {
      const until = Date.now() + 3;
      while (Date.now() < until) {
        // wait a few milliseconds
      }
      return newCorrelationId();
    })();
    expect(later.slice(4, 14) >= earlier.slice(4, 14)).toBe(true);
  });

  it('accepts a log-safe caller id and replaces anything else', () => {
    expect(resolveCorrelationId('cor_01JXYZ123')).toBe('cor_01JXYZ123');
    expect(resolveCorrelationId('3f2b8c1e-9d4a-4b7e-a1c2-0123456789ab')).toBe(
      '3f2b8c1e-9d4a-4b7e-a1c2-0123456789ab',
    );
    for (const bad of [
      undefined,
      '',
      'short',
      'bad id <script>',
      'x'.repeat(65),
      'a b c d e f g h',
    ]) {
      expect(resolveCorrelationId(bad)).toMatch(/^cor_/);
    }
    expect(resolveCorrelationId(['cor_first_value', 'other'])).toBe('cor_first_value');
    expect(isValidCorrelationId('cor_01JXYZ123')).toBe(true);
    expect(isValidCorrelationId('line\nbreak')).toBe(false);
  });

  it('keeps the request id format separate', () => {
    expect(resolveRequestId('client-req-0001')).toBe('client-req-0001');
    expect(resolveRequestId('nope nope')).toMatch(/^req_/);
  });
});

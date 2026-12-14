import { describe, expect, it } from 'vitest';

import {
  CORRELATION_ID_PATTERN,
  CorrelationScopes,
  isValidCorrelationId,
  newCorrelationId,
} from './correlation-scope';

function scopes(start = 1_000) {
  let clock = start;
  const instance = new CorrelationScopes(() => clock);
  return {
    instance,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('newCorrelationId', () => {
  it('is cor_ plus 26 characters and always acceptable to the backend', () => {
    const id = newCorrelationId();
    expect(id).toMatch(/^cor_[0-9a-z]{26}$/);
    expect(CORRELATION_ID_PATTERN.test(id)).toBe(true);
    expect(newCorrelationId()).not.toBe(id);
  });

  it('rejects ids the backend would replace', () => {
    expect(isValidCorrelationId('short')).toBe(false);
    expect(isValidCorrelationId('has space in it')).toBe(false);
    expect(isValidCorrelationId('x'.repeat(65))).toBe(false);
    expect(isValidCorrelationId('cor_ABC12345')).toBe(true);
  });
});

describe('CorrelationScopes', () => {
  it('keeps one id for a named operation across calls', () => {
    const { instance } = scopes();
    const first = instance.start('attempt:1');
    expect(instance.start('attempt:1')).toBe(first);
    expect(instance.get('attempt:1')).toBe(first);
    expect(instance.resolve('attempt:1')).toBe(first);
  });

  it('gives different operations different ids', () => {
    const { instance } = scopes();
    expect(instance.start('attempt:1')).not.toBe(instance.start('attempt:2'));
  });

  it('shares one ambient id inside a burst, then a new one', () => {
    const { instance, advance } = scopes();
    const first = instance.resolve();
    advance(100);
    expect(instance.resolve()).toBe(first);
    advance(1_000);
    expect(instance.resolve()).not.toBe(first);
  });

  it('ends a scope, and forgets one nobody used for a long time', () => {
    const { instance, advance } = scopes();
    const id = instance.start('payment');
    instance.end('payment');
    expect(instance.get('payment')).toBeNull();
    const second = instance.start('auth-flow', { idleTtlMs: 1_000 });
    advance(2_000);
    expect(instance.get('auth-flow')).toBeNull();
    expect(second).not.toBe(id);
  });

  it('lets an alias keep the id after the original scope ends', () => {
    const { instance } = scopes();
    const id = instance.start('exam-start:e1');
    instance.alias('exam-start:e1', 'attempt:a1');
    instance.end('exam-start:e1');
    expect(instance.get('attempt:a1')).toBe(id);
  });

  it('adopts the id the server answers with, for the whole operation', () => {
    const { instance } = scopes();
    const sent = instance.start('attempt:1');
    instance.adopt(sent, 'cor_server_assigned_1');
    expect(instance.get('attempt:1')).toBe('cor_server_assigned_1');
    instance.adopt('cor_server_assigned_1', 'bad id!');
    expect(instance.get('attempt:1')).toBe('cor_server_assigned_1');
  });

  it('uses a supplied id when it is valid and ignores an invalid one', () => {
    const { instance } = scopes();
    expect(instance.start('a', { id: 'cor_supplied_001' })).toBe('cor_supplied_001');
    expect(instance.start('b', { id: 'no' })).toMatch(/^cor_/);
  });
});

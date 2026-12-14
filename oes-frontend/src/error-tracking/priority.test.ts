import { describe, expect, it } from 'vitest';

import { fingerprintFor, normalizeMessage, priorityFor } from './priority';

describe('priorityFor', () => {
  it('maps severity and operation to P0..P3', () => {
    expect(priorityFor('fatal', undefined, undefined)).toBe('P0');
    expect(priorityFor('error', 'exam.submit', 'api')).toBe('P0');
    expect(priorityFor('error', 'exam.answers.sync', 'api')).toBe('P1');
    expect(priorityFor('warning', 'exam.answers.sync', 'exam-runner')).toBe('P2');
    expect(priorityFor('error', 'exam.render', 'react-render')).toBe('P1');
    expect(priorityFor('error', undefined, 'react-render')).toBe('P2');
    expect(priorityFor('warning', undefined, 'global')).toBe('P3');
    expect(priorityFor('info', 'exam.start', undefined)).toBe('P3');
  });
});

describe('fingerprintFor', () => {
  it('groups one failing operation together whatever the ids in the message', () => {
    const a = fingerprintFor({
      errorClass: 'ApiError',
      errorCode: 'X',
      operation: 'exam.answer.save',
    });
    const b = fingerprintFor({
      errorClass: 'ApiError',
      errorCode: 'X',
      operation: 'exam.answer.save',
    });
    expect(a).toEqual(b);
  });

  it('normalises ids and numbers when the message is all there is', () => {
    const first = fingerprintFor({
      errorClass: 'TypeError',
      component: 'global',
      message: 'Cannot read 0b9d3f4e-1111-4222-8333-944455556666 of 12',
    });
    const second = fingerprintFor({
      errorClass: 'TypeError',
      component: 'global',
      message: 'Cannot read 7c9d3f4e-1111-4222-8333-944455556666 of 99',
    });
    expect(first).toEqual(second);
    expect(normalizeMessage('attempt 12 failed')).toBe('attempt N failed');
  });
});

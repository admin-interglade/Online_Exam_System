import { describe, expect, it } from 'vitest';

import {
  classifyComponent,
  errorCodeOf,
  fingerprintFor,
} from '../../src/error-tracking/error-context.js';
import { computePriority, levelForStatus } from '../../src/error-tracking/priority.js';
import { releaseFor, releaseVersion } from '../../src/error-tracking/release.js';
import { ProviderError } from '../../src/integrations/errors.js';

describe('release ids', () => {
  it('uses the CI release version, then package version + commit, then dev', () => {
    expect(releaseVersion({ releaseVersion: '2026.10.30.1', packageVersion: '0.1.0' })).toBe(
      '2026.10.30.1',
    );
    expect(releaseVersion({ packageVersion: '0.1.0', gitSha: 'abcdef1234567' })).toBe(
      '0.1.0+abcdef1',
    );
    expect(releaseVersion({})).toBe('dev');
  });

  it('rejects an unsafe version and prefixes the component', () => {
    expect(releaseVersion({ releaseVersion: 'bad version; drop' })).toBe('dev');
    expect(releaseFor('evaluation-worker', { releaseVersion: '2026.10.30.1' })).toBe(
      'evaluation-worker@2026.10.30.1',
    );
  });
});

describe('priority and severity', () => {
  it('maps business impact to P0 to P3', () => {
    expect(computePriority({ level: 'fatal' })).toBe('P0');
    expect(computePriority({ level: 'error', operation: 'exam.submit' })).toBe('P0');
    expect(computePriority({ level: 'error', operation: 'exam.answer.save' })).toBe('P1');
    expect(computePriority({ level: 'error', component: 'payment' })).toBe('P1');
    expect(computePriority({ level: 'error', deadLetter: true })).toBe('P1');
    expect(computePriority({ level: 'error', statusCode: 500 })).toBe('P2');
    expect(computePriority({ level: 'warning', operation: 'exam.start' })).toBe('P3');
  });

  it('reports 5xx only', () => {
    expect(levelForStatus(500)).toBe('error');
    expect(levelForStatus(404)).toBeNull();
    expect(levelForStatus(422)).toBeNull();
  });
});

describe('grouping fingerprint', () => {
  it('is the same for the same failing operation, whatever the ids in the message', () => {
    const input = { operation: 'exam.answer.save', component: 'database', errorCode: '40001' };
    const one = fingerprintFor(new Error('attempt 481516 failed'), input);
    const two = fingerprintFor(new Error('attempt 99887766 failed'), input);
    expect(one).toEqual(two);
  });

  it('keeps different operations and different codeless bugs apart', () => {
    const base = { component: 'app' };
    expect(fingerprintFor(new Error('x'), { ...base, operation: 'exam.start' })).not.toEqual(
      fingerprintFor(new Error('x'), { ...base, operation: 'exam.submit' }),
    );
    expect(fingerprintFor(new TypeError('a is undefined'), base)).not.toEqual(
      fingerprintFor(new TypeError('b is null'), base),
    );
  });

  it('reads the error code from the error when none is given', () => {
    expect(errorCodeOf(Object.assign(new Error('x'), { code: '57P01' }), undefined)).toBe('57P01');
    expect(errorCodeOf(new Error('x'), 'EXPLICIT')).toBe('EXPLICIT');
  });
});

describe('component classification', () => {
  it('recognizes provider, database and redis failures', () => {
    expect(classifyComponent(new ProviderError('razorpay', 'upstream'))).toEqual({
      component: 'payment',
      provider: 'razorpay',
    });
    expect(classifyComponent(new ProviderError('ses-email', 'timeout')).component).toBe('email');
    expect(classifyComponent(new ProviderError('s3-storage', 'network')).component).toBe('storage');
    expect(classifyComponent(Object.assign(new Error('x'), { code: '08006' })).component).toBe(
      'database',
    );
    expect(
      classifyComponent(Object.assign(new Error('x'), { name: 'DatabaseError' })).component,
    ).toBe('database');
    expect(
      classifyComponent(Object.assign(new Error('x'), { name: 'RedisConnectionError' })).component,
    ).toBe('redis');
    expect(classifyComponent(new Error('plain')).component).toBe('app');
  });
});

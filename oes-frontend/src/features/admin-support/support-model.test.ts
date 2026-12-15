import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  checkId,
  describeSupportFailure,
  filtersFromParams,
  filtersToParams,
  humanize,
  levelLabel,
  rangeProblem,
  safeLinks,
  statusLook,
} from './support-model';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('checkId', () => {
  it('accepts a UUID and trims it', () => {
    expect(checkId(`  ${UUID}  `)).toEqual({ id: UUID });
  });
  it('refuses an empty or malformed id', () => {
    expect(checkId('   ')).toEqual({ problem: 'EMPTY' });
    expect(checkId('STU-10001')).toEqual({ problem: 'INVALID' });
    expect(checkId(`${UUID}; drop table`)).toEqual({ problem: 'INVALID' });
  });
});

describe('labels', () => {
  it('shows the level and unknown values readably', () => {
    expect(levelLabel('LEVEL_2')).toBe('Level 2');
    expect(levelLabel('FINALS')).toBe('FINALS');
    expect(humanize('NETWORK_RECONNECTED')).toBe('Network reconnected');
  });

  it('looks up the status the server sent, and shows an unknown one generically', () => {
    expect(statusLook('FAILED')).toEqual({ label: 'Failed', tone: 'error' });
    expect(statusLook('RECOVERED').tone).toBe('info');
    expect(statusLook('ESCALATED')).toEqual({ label: 'Escalated', tone: 'neutral' });
  });
});

describe('filters in the address', () => {
  it('round-trips the filters', () => {
    const filters = {
      from: '2026-12-15T09:00:00.000Z',
      to: '2026-12-15T10:00:00.000Z',
      eventTypes: ['LOGIN_FAILED'],
      page: 3,
      limit: 25,
    };
    expect(filtersFromParams(filtersToParams(filters))).toEqual(filters);
  });

  it('ignores values that are not valid', () => {
    const parsed = filtersFromParams(
      new URLSearchParams('page=-2&limit=9999&from=garbage&eventType=NOPE,PROCTOR_WARNING'),
    );
    expect(parsed).toEqual({
      from: null,
      to: null,
      eventTypes: ['PROCTOR_WARNING'],
      page: 1,
      limit: 50,
    });
  });

  it('refuses a start after the end', () => {
    expect(rangeProblem('2026-12-15T10:00:00Z', '2026-12-15T09:00:00Z')).not.toBeNull();
    expect(rangeProblem('2026-12-15T09:00:00Z', '2026-12-15T10:00:00Z')).toBeNull();
    expect(rangeProblem(null, '2026-12-15T10:00:00Z')).toBeNull();
  });
});

describe('safeLinks', () => {
  it('keeps only absolute https links', () => {
    const links = safeLinks({
      dashboardUrl: 'https://grafana.example.org/d/1',
      logsUrl: 'http://insecure.example.org',
      traceUrl: 'javascript:alert(1)',
      errorUrl: '//evil.example.org',
    });
    expect(links).toEqual([{ label: 'Dashboard', href: 'https://grafana.example.org/d/1' }]);
  });
});

describe('describeSupportFailure', () => {
  const failure = (kind: ConstructorParameters<typeof ApiError>[0], status?: number) =>
    describeSupportFailure(
      new ApiError(kind, { status, correlationId: 'cor_9', requestId: 'req_9' }),
      'attempt',
    );

  it('maps each failure to its screen and carries the backend references', () => {
    expect(failure('forbidden', 403)).toMatchObject({
      kind: 'forbidden',
      title: 'Access denied',
      correlationId: 'cor_9',
      requestId: 'req_9',
    });
    expect(failure('notFound', 404)).toMatchObject({
      kind: 'notFound',
      title: 'Attempt not found',
    });
    expect(failure('validation', 400).kind).toBe('validation');
    expect(failure('unauthorized', 401).kind).toBe('unauthorized');
    expect(failure('network').kind).toBe('unavailable');
    expect(failure('timeout').kind).toBe('unavailable');
    expect(failure('server', 503).kind).toBe('unavailable');
    expect(failure('server', 500).kind).toBe('other');
  });

  it('says student not found for a student lookup', () => {
    const result = describeSupportFailure(new ApiError('notFound', { status: 404 }), 'student');
    expect(result.title).toBe('Student not found');
  });

  it('never repeats the server message or a stack', () => {
    const error = new ApiError('server', { status: 500, cause: new Error('pg: pg: relation x') });
    const result = describeSupportFailure(error, 'attempt');
    expect(JSON.stringify(result)).not.toContain('pg:');
  });
});

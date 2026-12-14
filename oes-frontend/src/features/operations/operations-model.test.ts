import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  checkTone,
  describeOpsFailure,
  formatAge,
  incidentCreateInput,
  isReopen,
  nextStatuses,
  parseFollowUps,
  queueTone,
  rateTone,
  safeLinks,
  secondsSince,
  validateFollowUps,
  validateIncidentCreate,
  validateJiraKey,
  validateMaintenance,
  validateMinutes,
  validateNote,
  validateRunbook,
  validateThreshold,
} from './operations-model';

describe('safeLinks', () => {
  it('keeps only absolute https links', () => {
    const links = safeLinks({
      dashboardUrl: 'https://grafana.example.org/d/1',
      logsUrl: 'http://logs.example.org',
      traceUrl: 'javascript:alert(1)',
      errorUrl: '//evil.example.org',
      runbookUrl: 'https://user:pass@example.org/runbook',
    });
    expect(links).toEqual([{ label: 'Dashboard', href: 'https://grafana.example.org/d/1' }]);
  });
});

describe('status moves', () => {
  it('moves forward only, and a resolved item can only be reopened', () => {
    expect(nextStatuses('TRIGGERED')).toEqual([
      'ACKNOWLEDGED',
      'INVESTIGATING',
      'MITIGATED',
      'RESOLVED',
    ]);
    expect(nextStatuses('MITIGATED')).toEqual(['RESOLVED']);
    expect(nextStatuses('RESOLVED')).toEqual(['INVESTIGATING']);
    expect(isReopen('RESOLVED', 'INVESTIGATING')).toBe(true);
    expect(isReopen('TRIGGERED', 'RESOLVED')).toBe(false);
  });
});

describe('validation', () => {
  it('needs a note only when asked to', () => {
    expect(validateNote('', false)).toBeUndefined();
    expect(validateNote('ab', true)).toMatch(/at least 3/);
    expect(validateNote('x'.repeat(1001), false)).toMatch(/1000/);
  });

  it('checks a new incident', () => {
    const problems = validateIncidentCreate({
      title: 'ab',
      severity: null,
      affectedService: '',
      affectedFunctionality: '',
    });
    expect(Object.keys(problems).sort()).toEqual(['severity', 'title']);
    const input = incidentCreateInput(
      {
        title: ' Outage ',
        severity: 'P0',
        affectedService: ' exam-api ',
        affectedFunctionality: '',
      },
      'a1',
    );
    expect(input).toEqual({
      title: 'Outage',
      severity: 'P0',
      affectedService: 'exam-api',
      alertId: 'a1',
    });
    // An empty field is left out, because the server refuses a null.
    expect('affectedFunctionality' in input).toBe(false);
  });

  it('checks follow-ups, the Jira key and the runbook', () => {
    expect(parseFollowUps('a\n\n b \n')).toEqual(['a', 'b']);
    expect(
      validateFollowUps(Array.from({ length: 21 }, (_, i) => `a${String(i)}`).join('\n')),
    ).toMatch(/at most 20/);
    expect(validateJiraKey('')).toBeUndefined();
    expect(validateJiraKey('OES-123')).toBeUndefined();
    expect(validateJiraKey('oes 12')).toMatch(/OES-123/);
    expect(validateRunbook('exam-outage')).toBeUndefined();
    expect(validateRunbook('Exam Outage')).toMatch(/runbook file name/);
    expect(validateRunbook('https://wiki.example.org/rb')).toMatch(/runbook file name/);
  });

  it('checks a maintenance window', () => {
    const now = new Date('2026-12-20T10:00:00');
    const empty = validateMaintenance(
      { title: 'DB', scope: '', startsAt: '', endsAt: '', suppress: '' },
      now,
    );
    expect(Object.keys(empty).sort()).toEqual(['endsAt', 'scope', 'startsAt', 'title']);
    expect(
      validateMaintenance(
        {
          title: 'DB upgrade',
          scope: 'database',
          startsAt: '2026-12-21T02:00',
          endsAt: '2026-12-21T01:00',
          suppress: '',
        },
        now,
      ).endsAt,
    ).toMatch(/after the start/);
    expect(
      validateMaintenance(
        {
          title: 'DB upgrade',
          scope: 'database',
          startsAt: '2026-12-21T01:00',
          endsAt: '2026-12-21T02:00',
          suppress: 'HighApiLatency, ',
        },
        now,
      ),
    ).toEqual({});
  });

  it('checks minutes and thresholds', () => {
    expect(validateMinutes('30', 'Grace')).toBeUndefined();
    expect(validateMinutes('-1', 'Grace')).toMatch(/whole number/);
    expect(validateMinutes('2000', 'Grace')).toMatch(/at most 1440/);
    expect(validateThreshold('0.5')).toBeUndefined();
    expect(validateThreshold('abc')).toMatch(/number/);
  });
});

describe('display helpers', () => {
  it('formats ages', () => {
    expect(formatAge(null)).toBe('—');
    expect(formatAge(0.2)).toBe('<1 s');
    expect(formatAge(45)).toBe('45 s');
    expect(formatAge(125)).toBe('2 min');
    expect(formatAge(3900)).toBe('1 h 5 min');
  });

  it('measures how long ago an instant was', () => {
    const now = new Date('2026-12-20T10:00:30Z');
    expect(secondsSince('2026-12-20T10:00:00Z', now)).toBe(30);
    expect(secondsSince('nope', now)).toBeNull();
  });

  it('picks tones', () => {
    expect(rateTone(null)).toBe('neutral');
    expect(rateTone(0.2)).toBe('success');
    expect(rateTone(1)).toBe('warning');
    expect(rateTone(5)).toBe('error');
    expect(checkTone('healthy')).toBe('success');
    expect(checkTone('degraded')).toBe('warning');
    expect(checkTone('down')).toBe('error');
    expect(queueTone(10, 1)).toBe('error');
    expect(queueTone(5000, 0)).toBe('warning');
  });
});

describe('describeOpsFailure', () => {
  it('never shows server internals and carries the reference', () => {
    const failure = describeOpsFailure(
      new ApiError('server', { status: 500, correlationId: 'cor_abc123' }),
      'save',
    );
    expect(failure.message).toContain('cor_abc123');
    expect(failure.message).not.toMatch(/stack|sql|postgres/i);
  });
});

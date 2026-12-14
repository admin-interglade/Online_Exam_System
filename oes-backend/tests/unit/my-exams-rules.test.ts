import { describe, expect, it } from 'vitest';

import {
  buildCalendar,
  calendarFileName,
  calendarUid,
  cycleStartYear,
  type EligibilityFacts,
  escapeLikePattern,
  qualificationOf,
  registrationStatusOf,
  resultStatusOf,
  upcomingState,
  utcOffset,
  zonedDate,
  zonedTime,
} from '../../src/modules/my-exams/my-exams.rules.js';

const pass = { passed: true, code: null, message: 'ok' };
const fail = (code: string, message = code) => ({ passed: false, code, message });

function facts(
  overrides: Partial<Record<string, { passed: boolean; code: string | null; message: string }>>,
  running: string | null = null,
): EligibilityFacts {
  return {
    checks: {
      registrationFee: pass,
      registration: pass,
      examFee: pass,
      category: pass,
      levelProgression: pass,
      schedule: pass,
      consent: fail('CONSENT_MISSING'),
      previousAttempt: pass,
      ...overrides,
    },
    attempt: { existing: running ? { attemptId: running } : null },
  };
}

describe('upcomingState', () => {
  it('offers Start when every check but the consent passes (the start page takes the consent)', () => {
    expect(upcomingState(facts({}))).toEqual({
      status: 'LIVE',
      eligibilityStatus: 'ELIGIBLE',
      canStart: true,
      action: 'START',
      attemptId: null,
      message: null,
    });
  });

  it('keeps Start closed before the window and says why', () => {
    const state = upcomingState(facts({ schedule: fail('BEFORE_WINDOW', 'Not started yet.') }));
    expect(state).toMatchObject({ status: 'UPCOMING', canStart: false, action: null });
    expect(state.message).toBe('Not started yet.');
  });

  it('treats a slot that has not opened as upcoming and a closed window as expired', () => {
    expect(upcomingState(facts({ schedule: fail('WRONG_SLOT') })).status).toBe('UPCOMING');
    expect(upcomingState(facts({ schedule: fail('AFTER_WINDOW') }))).toMatchObject({
      status: 'EXPIRED',
      canStart: false,
    });
  });

  it('reports a missing registration or fee before anything else', () => {
    for (const key of ['registration', 'registrationFee', 'examFee']) {
      const state = upcomingState(facts({ [key]: fail('X'), category: fail('CATEGORY_MISMATCH') }));
      expect(state).toMatchObject({ status: 'REGISTRATION_INCOMPLETE', canStart: false });
    }
  });

  it('reports a refused student as not eligible, and a pending level result as pending', () => {
    expect(upcomingState(facts({ category: fail('CATEGORY_MISMATCH') }))).toMatchObject({
      status: 'NOT_ELIGIBLE',
      eligibilityStatus: 'NOT_ELIGIBLE',
      canStart: false,
    });
    expect(upcomingState(facts({ levelProgression: fail('LEVEL_RESULT_PENDING') }))).toMatchObject({
      status: 'NOT_ELIGIBLE',
      eligibilityStatus: 'PENDING',
    });
    expect(upcomingState(facts({ previousAttempt: fail('ATTEMPT_COMPLETED') })).canStart).toBe(
      false,
    );
  });

  it('offers Continue for a running attempt, and only while the checks still pass', () => {
    expect(upcomingState(facts({ consent: pass }, 'attempt-1'))).toMatchObject({
      status: 'IN_PROGRESS',
      canStart: true,
      action: 'CONTINUE',
      attemptId: 'attempt-1',
    });
    expect(
      upcomingState(facts({ schedule: fail('AFTER_WINDOW', 'Closed.') }, 'attempt-1')),
    ).toMatchObject({ status: 'IN_PROGRESS', canStart: false, action: null, message: 'Closed.' });
  });
});

describe('statuses', () => {
  it('maps the stored registration', () => {
    expect(registrationStatusOf('CONFIRMED')).toBe('REGISTERED');
    expect(registrationStatusOf('PENDING_PAYMENT')).toBe('PENDING_PAYMENT');
    expect(registrationStatusOf(null)).toBe('NOT_REGISTERED');
  });

  it('never calls an unpublished result anything but pending', () => {
    expect(resultStatusOf({ attemptStatus: 'SUBMITTED', published: true })).toBe('PUBLISHED');
    for (const status of ['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED']) {
      expect(resultStatusOf({ attemptStatus: status, published: false })).toBe('PENDING');
    }
    expect(resultStatusOf({ attemptStatus: 'ABANDONED', published: false })).toBe('NOT_AVAILABLE');
    expect(resultStatusOf({ attemptStatus: null, published: false })).toBe('NOT_ATTEMPTED');
  });

  it('maps the qualification', () => {
    expect(qualificationOf('QUALIFIED')).toBe('QUALIFIED');
    expect(qualificationOf('NOT_QUALIFIED')).toBe('NOT_QUALIFIED');
    expect(qualificationOf('PENDING_RANKING')).toBe('PENDING');
    expect(qualificationOf(null)).toBeNull();
  });
});

describe('filters', () => {
  it('reads an exam cycle label and refuses an inconsistent one', () => {
    expect(cycleStartYear('2026-27')).toBe(2026);
    expect(cycleStartYear('2099-00')).toBe(2099);
    expect(cycleStartYear('2026-28')).toBeNull();
    expect(cycleStartYear('26-27')).toBeNull();
  });

  it('makes search wildcards literal', () => {
    expect(escapeLikePattern('50%_a\\b')).toBe('50\\%\\_a\\\\b');
  });
});

describe('calendar', () => {
  const start = new Date('2026-11-15T04:30:00Z'); // 10:00 in Kolkata
  const end = new Date('2026-11-15T05:30:00Z');
  const event = {
    examId: '11111111-1111-4111-8111-111111111111',
    studentId: '22222222-2222-4222-8222-222222222222',
    examName: 'Abacus Championship',
    levelName: 'Level 1',
    description: 'Bring a pencil; no calculators, please.',
    startAt: start,
    endAt: end,
    timeZone: 'Asia/Kolkata',
    location: 'Online',
    updatedAt: new Date('2026-10-01T00:00:00Z'),
    sequence: 3,
    now: new Date('2026-11-01T00:00:00Z'),
  };

  it('formats the zone’s date, time and offset', () => {
    expect(zonedDate(start, 'Asia/Kolkata')).toBe('2026-11-15');
    expect(zonedTime(start, 'Asia/Kolkata')).toBe('10:00:00');
    expect(utcOffset(start, 'Asia/Kolkata')).toBe('+0530');
    expect(utcOffset(start, 'UTC')).toBe('+0000');
    expect(utcOffset(new Date('2026-01-15T12:00:00Z'), 'America/New_York')).toBe('-0500');
  });

  it('writes a valid single event with the zone, times, summary and a stable id', () => {
    const ics = buildCalendar(event);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    const lines = ics.split('\r\n');
    expect(lines).toContain('SUMMARY:Abacus Championship - Level 1');
    expect(lines).toContain('DTSTART;TZID=Asia/Kolkata:20261115T100000');
    expect(lines).toContain('DTEND;TZID=Asia/Kolkata:20261115T110000');
    expect(lines).toContain('TZID:Asia/Kolkata');
    expect(lines).toContain('TZOFFSETTO:+0530');
    expect(lines).toContain('SEQUENCE:3');
    expect(lines).toContain('DTSTAMP:20261101T000000Z');
    expect(lines).toContain(`UID:${calendarUid(event.examId, event.studentId)}`);
    // Escaped text, and the student id never appears in clear.
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain(
      'DESCRIPTION:Level 1 online examination. Bring a pencil\\; no calculators\\, please.',
    );
    expect(ics).not.toContain(event.studentId);
    expect(buildCalendar({ ...event, now: new Date() })).toContain(
      `UID:${calendarUid(event.examId, event.studentId)}`,
    );
    expect(calendarUid(event.examId, 'someone-else')).not.toBe(
      calendarUid(event.examId, event.studentId),
    );
  });

  it('folds long lines at 75 octets', () => {
    const ics = buildCalendar({ ...event, description: 'x'.repeat(300) });
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    }
  });

  it('names the file safely', () => {
    expect(calendarFileName('Level 1', 'Abacus Championship')).toBe(
      'level-1-abacus-championship.ics',
    );
    expect(calendarFileName('', '"; rm -rf /')).toBe('rm-rf.ics');
    expect(calendarFileName('', '日本語')).toBe('exam.ics');
  });
});

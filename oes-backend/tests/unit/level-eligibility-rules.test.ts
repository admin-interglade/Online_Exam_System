import { describe, expect, it } from 'vitest';

import {
  buildRulesSnapshot,
  readRulesSnapshot,
} from '../../src/modules/exam-attempts/rules-snapshot.js';
import {
  derivedStatus,
  formatDay,
  formatWindow,
  grantsAccess,
  INVITATION_MESSAGES,
  invitationReason,
  targetExamState,
} from '../../src/modules/level-eligibility/level-eligibility.rules.js';

const NOW = new Date('2026-11-10T09:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe('derived eligibility status', () => {
  it('turns an ELIGIBLE row whose expiry passed into EXPIRED, nothing else', () => {
    expect(derivedStatus({ status: 'ELIGIBLE', expiresAt: at(-1) }, NOW)).toBe('EXPIRED');
    expect(derivedStatus({ status: 'ELIGIBLE', expiresAt: NOW }, NOW)).toBe('EXPIRED');
    expect(derivedStatus({ status: 'ELIGIBLE', expiresAt: at(1) }, NOW)).toBe('ELIGIBLE');
    expect(derivedStatus({ status: 'ELIGIBLE', expiresAt: null }, NOW)).toBe('ELIGIBLE');
    expect(derivedStatus({ status: 'USED', expiresAt: at(-60) }, NOW)).toBe('USED');
    expect(derivedStatus({ status: 'NOT_ELIGIBLE', expiresAt: at(-60) }, NOW)).toBe('NOT_ELIGIBLE');
  });

  it('lets only eligible and used rows through the level check', () => {
    expect(grantsAccess('ELIGIBLE')).toBe(true);
    expect(grantsAccess('USED')).toBe(true);
    for (const status of ['PENDING', 'NOT_ELIGIBLE', 'EXPIRED'] as const) {
      expect(grantsAccess(status)).toBe(false);
    }
  });
});

describe('the state of the target exam', () => {
  it('is derived from its status and window', () => {
    const window = { startsAt: at(60), endsAt: at(240) };
    expect(targetExamState({ status: 'PUBLISHED', ...window }, NOW)).toBe('SCHEDULED');
    expect(
      targetExamState({ status: 'PUBLISHED', startsAt: at(-5), endsAt: at(240) }, NOW),
    ).toBe('OPEN');
    expect(
      targetExamState({ status: 'PUBLISHED', startsAt: at(-300), endsAt: at(-60) }, NOW),
    ).toBe('CLOSED');
    expect(targetExamState({ status: 'CANCELLED', ...window }, NOW)).toBe('CANCELLED');
    expect(targetExamState({ status: 'CLOSED', ...window }, NOW)).toBe('CLOSED');
    expect(targetExamState({ status: 'PUBLISHED', startsAt: null, endsAt: null }, NOW)).toBe(
      'OPEN',
    );
  });
});

describe('why there is no invitation', () => {
  const none = { rows: [], hasQualifiedSource: false, results: [] };

  it('picks the most specific reason', () => {
    expect(invitationReason(none)).toBe('NO_LEVEL_1_RESULT');
    expect(invitationReason({ ...none, results: [{ status: 'PROVISIONAL' }] })).toBe(
      'LEVEL_1_RESULT_PENDING',
    );
    expect(invitationReason({ ...none, results: [{ status: 'PUBLISHED' }] })).toBe(
      'LEVEL_1_NOT_QUALIFIED',
    );
    expect(
      invitationReason({ ...none, hasQualifiedSource: true, results: [{ status: 'PUBLISHED' }] }),
    ).toBe('NO_EXAM_SCHEDULED');
    expect(invitationReason({ ...none, rows: [{ status: 'EXPIRED' }] })).toBe(
      'ELIGIBILITY_EXPIRED',
    );
    expect(invitationReason({ ...none, rows: [{ status: 'NOT_ELIGIBLE' }] })).toBe(
      'ELIGIBILITY_REVOKED',
    );
    // A stored row's state wins over the results.
    expect(
      invitationReason({
        rows: [{ status: 'NOT_ELIGIBLE' }],
        hasQualifiedSource: true,
        results: [{ status: 'PUBLISHED' }],
      }),
    ).toBe('ELIGIBILITY_REVOKED');
  });

  it('has a friendly message for every reason', () => {
    for (const message of Object.values(INVITATION_MESSAGES)) {
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toMatch(/sql|database|exception/i);
    }
  });
});

describe('invitation wording', () => {
  it('formats the date and the window in the organization time zone', () => {
    const starts = new Date('2026-11-15T03:30:00Z');
    const ends = new Date('2026-11-15T06:30:00Z');
    expect(formatDay(starts, 'Asia/Kolkata')).toBe('15 November 2026');
    expect(formatWindow(starts, ends, 'Asia/Kolkata')).toBe('9:00 am to 12:00 pm');
    expect(formatDay(null, 'Asia/Kolkata')).toBe('A date to be confirmed');
    expect(formatWindow(null, ends, 'Asia/Kolkata')).toBe('To be confirmed');
  });
});

describe('the rules snapshot of an attempt', () => {
  const template = {
    versionId: '7a5c7a5c-7a5c-47a5-8a5c-7a5c7a5c7a5c',
    versionNumber: 3,
    navigationMode: 'LOCKED_SEQUENTIAL' as const,
    negativeMarkingEnabled: true,
    negativeMarks: 0.5,
    overallPassPercentage: 60,
    progression: { type: 'RANK' as const, value: 10 },
    scoringConfig: { scorePrecision: 1 },
    sections: [
      {
        position: 1,
        name: 'Logic',
        questionCount: 5,
        marksPerQuestion: 2,
        topics: ['logic'],
        easyCount: 1,
        mediumCount: 2,
        hardCount: 2,
        minimumScore: 3,
      },
    ],
  };

  it('captures the template, the policies and the pool, and reads back the same', () => {
    const snapshot = buildRulesSnapshot({
      template,
      durationMinutes: 60,
      answerKeyVersion: 2,
      proctoringPolicy: { enabled: true, maxViolations: 5 },
      resumePolicy: { enabled: true, maxResumes: 3 },
      now: NOW,
    });
    expect(snapshot).toMatchObject({
      version: 1,
      templateVersionId: template.versionId,
      templateVersionNumber: 3,
      durationMinutes: 60,
      navigationMode: 'LOCKED_SEQUENTIAL',
      negativeMarking: { enabled: true, marks: 0.5 },
      overallPassPercentage: 60,
      progression: { type: 'RANK', value: 10 },
      answerKeyVersion: 2,
      capturedAt: NOW.toISOString(),
    });
    expect(snapshot.questionPool.sections[0]).toMatchObject({
      position: 1,
      questionCount: 5,
      minimumScore: 3,
      topics: ['logic'],
    });
    // Stored as JSON and read back by the runner and the evaluation engine.
    expect(readRulesSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });

  it('describes an exam without a template with the defaults', () => {
    const snapshot = buildRulesSnapshot({
      template: null,
      durationMinutes: 30,
      answerKeyVersion: 1,
      proctoringPolicy: null,
      resumePolicy: null,
      now: NOW,
    });
    expect(snapshot).toMatchObject({
      templateVersionId: null,
      navigationMode: 'FREE',
      negativeMarking: { enabled: false, marks: null },
      overallPassPercentage: null,
      progression: { type: 'NONE', value: null },
    });
    expect(snapshot.questionPool.sections).toEqual([]);
  });

  it('ignores a missing or unreadable snapshot', () => {
    expect(readRulesSnapshot(null)).toBeNull();
    expect(readRulesSnapshot(undefined)).toBeNull();
    expect(readRulesSnapshot({ version: 2 })).toBeNull();
    expect(readRulesSnapshot('nope')).toBeNull();
  });
});

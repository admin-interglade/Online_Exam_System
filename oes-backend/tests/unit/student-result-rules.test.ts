import { describe, expect, it } from 'vitest';

import {
  renderResultPdf,
  resultFileName,
  resultLines,
} from '../../src/modules/exam-evaluation/student-result.pdf.js';
import {
  qualificationView,
  reattemptLeft,
  sectionViews,
  type StudentResultView,
} from '../../src/modules/exam-evaluation/student-result.rules.js';

const section = {
  position: 1,
  name: 'Mathematical Ability',
  maxMarks: 50,
  marksObtained: 42,
  percentage: 84,
  correct: 21,
  incorrect: 2,
  unanswered: 2,
};

describe('section comparison', () => {
  it('adds the anonymous average and top score with signed differences', () => {
    expect(sectionViews([section], [{ position: 1, averageScore: 31.5, topScore: 50 }])).toEqual([
      {
        sectionId: 'section-1',
        name: 'Mathematical Ability',
        maxMarks: 50,
        marksObtained: 42,
        percentage: 84,
        correctCount: 21,
        incorrectCount: 2,
        unansweredCount: 2,
        averageScore: 31.5,
        topperScore: 50,
        differenceFromAverage: 10.5,
        differenceFromTopper: -8,
      },
    ]);
  });

  it('rounds differences to two decimals and leaves them null without statistics', () => {
    const [rounded] = sectionViews(
      [{ ...section, marksObtained: 10.1 }],
      [{ position: 1, averageScore: 3.33, topScore: 10.3 }],
    );
    expect(rounded).toMatchObject({ differenceFromAverage: 6.77, differenceFromTopper: -0.2 });

    const [none] = sectionViews([section], [{ position: 2, averageScore: 1, topScore: 2 }]);
    expect(none).toMatchObject({
      averageScore: null,
      topperScore: null,
      differenceFromAverage: null,
      differenceFromTopper: null,
    });
  });
});

describe('qualification view', () => {
  const level2 = { code: 'LEVEL_2', name: 'Level 2' };

  it('shows a pending ranking as PENDING without any action', () => {
    const view = qualificationView({
      stored: 'PENDING_RANKING',
      nextLevel: null,
      invitation: null,
      reattemptAvailable: false,
    });
    expect(view).toMatchObject({ status: 'PENDING', nextLevel: null, nextExamAvailable: null });
    expect(view.actions).toEqual({
      viewNextLevel: false,
      improvementPlan: false,
      registerReattempt: false,
    });
  });

  it('offers the next level to a qualified student, with or without a scheduled exam', () => {
    const open = qualificationView({
      stored: 'QUALIFIED',
      nextLevel: level2,
      invitation: { kind: 'ELIGIBLE' },
      reattemptAvailable: false,
    });
    expect(open).toMatchObject({
      status: 'QUALIFIED',
      nextLevel: 'LEVEL_2',
      nextLevelName: 'Level 2',
      nextExamAvailable: true,
      actions: { viewNextLevel: true, improvementPlan: false, registerReattempt: false },
    });
    expect(open.nextSteps).toContain('Review the Level 2 exam details.');

    const unscheduled = qualificationView({
      stored: 'QUALIFIED',
      nextLevel: level2,
      invitation: { kind: 'NOT_ELIGIBLE', reason: 'NO_EXAM_SCHEDULED', message: 'x' },
      reattemptAvailable: false,
    });
    expect(unscheduled).toMatchObject({ status: 'QUALIFIED', nextExamAvailable: false });
    expect(unscheduled.nextSteps.join(' ')).toMatch(/not scheduled yet/);
  });

  it('reads a withdrawn or expired eligibility as NOT_ELIGIBLE with the reason', () => {
    for (const reason of ['ELIGIBILITY_REVOKED', 'ELIGIBILITY_EXPIRED']) {
      const view = qualificationView({
        stored: 'QUALIFIED',
        nextLevel: level2,
        invitation: { kind: 'NOT_ELIGIBLE', reason, message: 'Withdrawn.' },
        reattemptAvailable: false,
      });
      expect(view).toMatchObject({ status: 'NOT_ELIGIBLE', message: 'Withdrawn.' });
      expect(view.actions.viewNextLevel).toBe(false);
    }
  });

  it('qualifies without actions when there is no next level', () => {
    expect(
      qualificationView({
        stored: 'QUALIFIED',
        nextLevel: null,
        invitation: null,
        reattemptAvailable: false,
      }),
    ).toMatchObject({ status: 'QUALIFIED', nextLevel: null, actions: { viewNextLevel: false } });
  });

  it('offers improvement, and a re-attempt only when one is left, to a non-qualified student', () => {
    const withRetry = qualificationView({
      stored: 'NOT_QUALIFIED',
      nextLevel: null,
      invitation: null,
      reattemptAvailable: true,
    });
    expect(withRetry.actions).toEqual({
      viewNextLevel: false,
      improvementPlan: true,
      registerReattempt: true,
    });
    expect(withRetry.message).toMatch(/Keep learning/);
    expect(
      qualificationView({
        stored: 'NOT_QUALIFIED',
        nextLevel: null,
        invitation: null,
        reattemptAvailable: false,
      }).actions.registerReattempt,
    ).toBe(false);
  });
});

describe('re-attempt left', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const base = {
    levelSequence: 1,
    finishedAttempts: 1,
    maxAttempts: 2,
    examStatus: 'PUBLISHED',
    examEndsAt: new Date('2026-12-31T00:00:00Z'),
    now,
  };

  it('needs Level 1, an attempt left and an exam that is published and not over', () => {
    expect(reattemptLeft(base)).toBe(true);
    expect(reattemptLeft({ ...base, examEndsAt: null })).toBe(true);
    expect(reattemptLeft({ ...base, levelSequence: 2 })).toBe(false);
    expect(reattemptLeft({ ...base, finishedAttempts: 2 })).toBe(false);
    expect(reattemptLeft({ ...base, examStatus: 'CLOSED' })).toBe(false);
    expect(reattemptLeft({ ...base, examEndsAt: new Date('2026-12-01T00:00:00Z') })).toBe(false);
  });
});

describe('result PDF', () => {
  const view: StudentResultView = {
    attemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    exam: {
      examId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      name: 'Online Examination',
      level: 'LEVEL_1',
      levelName: 'Level 1',
      examCycle: null,
    },
    student: { name: 'Kavya Rao', rollNumber: null },
    result: {
      totalMarks: 350,
      marksObtained: 276,
      percentage: 78.86,
      percentile: 91.42,
      overallRank: 42,
      categoryRank: 12,
      schoolRank: null,
      totals: { overall: 1200, category: 300, school: null },
      outcome: 'PASS',
      status: 'QUALIFIED',
      publishedAt: '2026-11-15T10:00:00Z',
      evaluationVersion: 1,
    },
    sections: sectionViews([section], [{ position: 1, averageScore: 31.5, topScore: 50 }]),
    qualification: qualificationView({
      stored: 'QUALIFIED',
      nextLevel: { code: 'LEVEL_2', name: 'Level 2' },
      invitation: { kind: 'ELIGIBLE' },
      reattemptAvailable: false,
    }),
    download: { available: true },
  };

  it('prints the same published values the page shows', () => {
    const lines = resultLines(view, 'Asia/Kolkata');
    expect(lines.details).toContainEqual(['Published on', '15 November 2026']);
    expect(lines.details.map(([label]) => label)).not.toContain('Roll number');
    expect(lines.summary).toEqual(
      expect.arrayContaining([
        ['Marks obtained', '276 / 350'],
        ['Percentage', '78.86%'],
        ['Percentile', '91.42'],
        ['Overall rank', '#42 of 1200'],
        ['School rank', 'Not ranked'],
        ['Qualification', 'Qualified'],
      ]),
    );
    expect(lines.sections).toEqual([
      ['Mathematical Ability', '42 / 50', '84%', '31.5', '50', '+10.5'],
    ]);
  });

  it('renders a PDF with a safe file name', async () => {
    expect(resultFileName(view)).toBe('result-Online-Examination-Level-1.pdf');
    expect(resultFileName({ ...view, exam: { ...view.exam, name: '../"x"', levelName: '' } })).toBe(
      'result-x.pdf',
    );
    const file = await renderResultPdf(view, 'Interglade', 'Asia/Kolkata');
    expect(file.contentType).toBe('application/pdf');
    expect(file.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

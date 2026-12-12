import { describe, expect, it } from 'vitest';

import {
  backoffMs,
  decidePass,
  decideQualification,
  evaluateQuestion,
  nextLevelOf,
  overallThreshold,
  type QuestionInput,
  rankPopulation,
  type RankRow,
  roundTo,
  ruleFor,
  scoreAttempt,
} from '../../src/modules/exam-evaluation/exam-evaluation.rules.js';
import {
  DEFAULT_SCORING_CONFIG,
  type ScoringConfig,
} from '../../src/modules/system-settings/index.js';

const config = (overrides: Partial<ScoringConfig> = {}): ScoringConfig => ({
  ...DEFAULT_SCORING_CONFIG,
  ...overrides,
});

let counter = 0;
function question(overrides: Partial<QuestionInput> = {}): QuestionInput {
  counter += 1;
  return {
    questionId: `q-${String(counter)}`,
    position: counter,
    sectionPosition: 1,
    sectionName: 'Section 1',
    type: 'SINGLE_CHOICE',
    marks: 2,
    negativeMarks: 0.5,
    correctOptionIds: ['right'],
    answerKey: null,
    answered: true,
    selectedOptionIds: ['right'],
    numeric: null,
    text: null,
    ...overrides,
  };
}
const wrong = (overrides: Partial<QuestionInput> = {}) =>
  question({ selectedOptionIds: ['other'], ...overrides });
const blank = (overrides: Partial<QuestionInput> = {}) =>
  question({ answered: false, selectedOptionIds: [], ...overrides });

describe('question evaluators', () => {
  it('scores single choice: correct +marks, wrong -negative, unanswered 0', () => {
    expect(evaluateQuestion(question(), config())).toMatchObject({
      isCorrect: true,
      marksAwarded: 2,
      negativeMarks: 0,
      finalMarks: 2,
    });
    expect(evaluateQuestion(wrong(), config())).toMatchObject({
      isCorrect: false,
      marksAwarded: 0,
      negativeMarks: 0.5,
      finalMarks: -0.5,
    });
    expect(evaluateQuestion(blank(), config())).toMatchObject({
      isCorrect: null,
      marksAwarded: 0,
      negativeMarks: 0,
      finalMarks: 0,
    });
  });

  it('scores true/false like a single choice', () => {
    expect(evaluateQuestion(question({ type: 'TRUE_FALSE' }), config()).finalMarks).toBe(2);
    expect(
      evaluateQuestion(wrong({ type: 'TRUE_FALSE', negativeMarks: 1 }), config()).finalMarks,
    ).toBe(-1);
  });

  it('scores numeric answers against the key', () => {
    const numeric = (value: number | null) =>
      question({
        type: 'NUMERIC',
        answerKey: { value: 42 },
        numeric: value,
        answered: value !== null,
        selectedOptionIds: [],
      });
    expect(evaluateQuestion(numeric(42), config()).isCorrect).toBe(true);
    expect(evaluateQuestion(numeric(41), config()).finalMarks).toBe(-0.5);
    expect(evaluateQuestion(numeric(null), config()).isCorrect).toBeNull();
  });

  it('does not guess a multiple choice strategy: no configuration scores 0 with a warning', () => {
    const multiple = question({
      type: 'MULTIPLE_CHOICE',
      correctOptionIds: ['a', 'b'],
      selectedOptionIds: ['a', 'b'],
    });
    expect(evaluateQuestion(multiple, config())).toMatchObject({
      finalMarks: 0,
      warning: 'MULTIPLE_CHOICE_NOT_CONFIGURED',
    });
  });

  it('applies ALL_OR_NOTHING and PARTIAL_MARKING to multiple choice', () => {
    const base = { type: 'MULTIPLE_CHOICE', correctOptionIds: ['a', 'b'], marks: 4 };
    const all = config({ multipleChoice: 'ALL_OR_NOTHING' });
    const partial = config({ multipleChoice: 'PARTIAL_MARKING' });
    expect(
      evaluateQuestion(question({ ...base, selectedOptionIds: ['a', 'b'] }), all).finalMarks,
    ).toBe(4);
    expect(evaluateQuestion(question({ ...base, selectedOptionIds: ['a'] }), all).finalMarks).toBe(
      -0.5,
    );
    expect(
      evaluateQuestion(question({ ...base, selectedOptionIds: ['a'] }), partial),
    ).toMatchObject({
      finalMarks: 2,
      isCorrect: false,
    });
    expect(
      evaluateQuestion(question({ ...base, selectedOptionIds: ['a', 'x'] }), partial).finalMarks,
    ).toBe(-0.5);
    expect(
      evaluateQuestion(question({ ...base, selectedOptionIds: ['a', 'b'] }), partial).isCorrect,
    ).toBe(true);
  });

  it('reports an unsupported type instead of scoring it', () => {
    expect(evaluateQuestion(question({ type: 'SHORT_TEXT' }), config())).toMatchObject({
      finalMarks: 0,
      warning: 'UNSUPPORTED_TYPE:SHORT_TEXT',
    });
  });

  it('takes the marks of a section override before the snapshot', () => {
    const overridden = config({
      sections: [{ position: 2, marksPerQuestion: 5, negativeMarks: 1 }],
    });
    const inTwo = question({ sectionPosition: 2 });
    expect(ruleFor(inTwo, overridden)).toEqual({ marks: 5, negativeMarks: 1 });
    expect(ruleFor(question({ sectionPosition: 1 }), overridden)).toEqual({
      marks: 2,
      negativeMarks: 0.5,
    });
    expect(evaluateQuestion(inTwo, overridden).finalMarks).toBe(5);
    expect(evaluateQuestion(wrong({ sectionPosition: 2 }), overridden).finalMarks).toBe(-1);
  });

  it('applies only the override that is set', () => {
    const marksOnly = config({ sections: [{ position: 1, marksPerQuestion: 3 }] });
    expect(ruleFor(question(), marksOnly)).toEqual({ marks: 3, negativeMarks: 0.5 });
  });
});

describe('section and total scores', () => {
  const mixed = () => [
    question({ sectionPosition: 1, sectionName: 'A' }),
    question({ sectionPosition: 1, sectionName: 'A' }),
    wrong({ sectionPosition: 2, sectionName: 'B' }),
    blank({ sectionPosition: 2, sectionName: 'B' }),
  ];

  it('sums question marks per section and in total', () => {
    const score = scoreAttempt(
      [
        question({ sectionPosition: 1, sectionName: 'A' }),
        wrong({ sectionPosition: 1, sectionName: 'A' }),
        question({ sectionPosition: 2, sectionName: 'B' }),
        blank({ sectionPosition: 2, sectionName: 'B' }),
      ],
      config(),
    );
    expect(score.sections.map((s) => [s.name, s.score, s.maximumMarks, s.percentage])).toEqual([
      ['A', 1.5, 4, 37.5],
      ['B', 2, 4, 50],
    ]);
    expect(score).toMatchObject({
      maximumMarks: 8,
      score: 3.5,
      percentage: 43.75,
      correct: 2,
      incorrect: 1,
      unanswered: 1,
      attempted: 3,
    });
  });

  it('floors a negative section at zero by default, so the total is the sum of floored sections', () => {
    const score = scoreAttempt(mixed(), config());
    expect(score.sections.map((s) => s.score)).toEqual([4, 0]);
    expect(score.score).toBe(4);
  });

  it('keeps negative section scores when the template allows them', () => {
    const score = scoreAttempt(mixed(), config({ allowNegativeScores: true }));
    expect(score.sections.map((s) => s.score)).toEqual([4, -0.5]);
    expect(score.score).toBe(3.5);
  });

  it('floors the total at zero', () => {
    const score = scoreAttempt([wrong(), wrong()], config());
    expect(score.score).toBe(0);
    expect(score.percentage).toBe(0);
  });

  it('never exceeds the maximum marks', () => {
    const score = scoreAttempt([question(), question()], config());
    expect(score.score).toBeLessThanOrEqual(score.maximumMarks);
    expect(score.percentage).toBe(100);
  });

  it('rounds only the stored values and computes percentages from the unrounded score', () => {
    // 3 correct of 3 at 1/3 each is not representable; precision 1 stores 1, the pass check sees 100%.
    const items = [
      question({ marks: 1 / 3 }),
      question({ marks: 1 / 3 }),
      question({ marks: 1 / 3 }),
    ];
    const score = scoreAttempt(items, config({ scorePrecision: 1, percentagePrecision: 0 }));
    expect(score.score).toBe(1);
    expect(score.percentage).toBe(100);
    const scored = scoreAttempt(
      [question({ marks: 0.333 }), wrong({ marks: 0.333, negativeMarks: 0 })],
      config({ scorePrecision: 2, percentagePrecision: 1 }),
    );
    expect(scored.score).toBe(0.33);
    expect(scored.rawScore).toBeCloseTo(0.333, 6);
    expect(scored.percentage).toBe(50);
  });

  it('reports each warning once', () => {
    const score = scoreAttempt(
      [question({ type: 'SHORT_TEXT' }), question({ type: 'SHORT_TEXT' }), question()],
      config(),
    );
    expect(score.warnings).toEqual(['UNSUPPORTED_TYPE:SHORT_TEXT']);
  });

  it('roundTo handles the usual float edge', () => {
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(2.5, 0)).toBe(3);
  });
});

describe('pass / fail', () => {
  const sections = () =>
    scoreAttempt(
      [
        question({ sectionPosition: 1, sectionName: 'A' }),
        question({ sectionPosition: 1, sectionName: 'A' }),
        question({ sectionPosition: 2, sectionName: 'B' }),
        wrong({ sectionPosition: 2, sectionName: 'B' }),
        wrong({ sectionPosition: 2, sectionName: 'B' }),
      ],
      config(),
    );
  const criteria = (overrides = {}) => ({
    overallPercentage: 50,
    sectionMinimumScores: new Map<number, number>(),
    sectionMinimumPercentage: null,
    ...overrides,
  });

  it('passes on the overall percentage alone', () => {
    // 5 of 10 marks (section A 4, section B 1).
    expect(decidePass(sections(), criteria())).toEqual({ result: 'PASS', failedCriteria: [] });
    expect(decidePass(sections(), criteria({ overallPercentage: 61 })).result).toBe('FAIL');
  });

  it('fails when a section minimum score is missed even if the overall mark passes', () => {
    const decision = decidePass(sections(), criteria({ sectionMinimumScores: new Map([[2, 3]]) }));
    expect(decision.result).toBe('FAIL');
    expect(decision.failedCriteria).toEqual(['SECTION_MINIMUM_SCORE:2']);
  });

  it('applies the section minimum percentage to every section', () => {
    // Section B scores 1 of 6 = 16.7%.
    const decision = decidePass(sections(), criteria({ sectionMinimumPercentage: 40 }));
    expect(decision).toEqual({ result: 'FAIL', failedCriteria: ['SECTION_MINIMUM_PERCENTAGE:2'] });
    expect(decidePass(sections(), criteria({ sectionMinimumPercentage: 16 })).result).toBe('PASS');
  });

  it('derives the threshold: template, then pass marks, then 40', () => {
    expect(overallThreshold({ templatePercentage: 60, passMarks: 10, totalMarks: 100 })).toBe(60);
    expect(overallThreshold({ templatePercentage: null, passMarks: 35, totalMarks: 70 })).toBe(50);
    expect(overallThreshold({ templatePercentage: null, passMarks: null, totalMarks: 70 })).toBe(
      40,
    );
  });
});

describe('qualification', () => {
  it('never qualifies a fail', () => {
    expect(decideQualification('FAIL', { type: 'NONE', value: null }, null)).toBe('NOT_QUALIFIED');
    expect(
      decideQualification('FAIL', { type: 'RANK', value: 10 }, { overallRank: 1, percentile: 99 }),
    ).toBe('NOT_QUALIFIED');
  });

  it('qualifies a pass when there is no rank rule', () => {
    expect(decideQualification('PASS', { type: 'NONE', value: null }, null)).toBe('QUALIFIED');
  });

  it('waits for the ranking, then decides rank and percentile rules', () => {
    const rank = { type: 'RANK', value: 10 } as const;
    expect(decideQualification('PASS', rank, null)).toBe('PENDING_RANKING');
    expect(decideQualification('PASS', rank, { overallRank: 10, percentile: 50 })).toBe(
      'QUALIFIED',
    );
    expect(decideQualification('PASS', rank, { overallRank: 11, percentile: 99 })).toBe(
      'NOT_QUALIFIED',
    );
    const percentile = { type: 'PERCENTILE', value: 80 } as const;
    expect(decideQualification('PASS', percentile, null)).toBe('PENDING_RANKING');
    expect(decideQualification('PASS', percentile, { overallRank: 99, percentile: 80 })).toBe(
      'QUALIFIED',
    );
    expect(decideQualification('PASS', percentile, { overallRank: 1, percentile: 79.9 })).toBe(
      'NOT_QUALIFIED',
    );
  });

  it('takes the next level from the override or the next sequence, never a fixed name', () => {
    const levels = [
      { code: 'Level 1', sequence: 1 },
      { code: 'Level 2', sequence: 2 },
      { code: 'Level 3', sequence: 3 },
    ];
    expect(nextLevelOf(null, levels, 1)).toBe('Level 2');
    expect(nextLevelOf(null, levels, 2)).toBe('Level 3');
    expect(nextLevelOf(null, levels, 3)).toBeNull();
    expect(nextLevelOf('LEVEL_3', levels, 1)).toBe('LEVEL_3');
  });
});

describe('ranking', () => {
  let n = 0;
  const row = (overrides: Partial<RankRow> = {}): RankRow => {
    n += 1;
    return {
      evaluationId: `e-${String(n)}`,
      categoryId: null,
      schoolId: null,
      score: 10,
      correct: 5,
      incorrect: 0,
      submittedAt: new Date('2026-10-30T10:00:00Z'),
      sectionScores: [5, 5],
      ...overrides,
    };
  };
  const ranksOf = (rows: RankRow[], tieBreakers: string[] = []) =>
    new Map(rankPopulation(rows, tieBreakers).map((item) => [item.evaluationId, item]));

  it('ranks by score with shared ranks for ties (1, 2, 2, 4)', () => {
    const rows = [row({ score: 9 }), row({ score: 8 }), row({ score: 8 }), row({ score: 5 })];
    const ranks = ranksOf(rows);
    expect(rows.map((r) => ranks.get(r.evaluationId)?.overallRank)).toEqual([1, 2, 2, 4]);
    expect(rows.every((r) => ranks.get(r.evaluationId)?.overallTotal === 4)).toBe(true);
  });

  it('breaks ties with the configured rules in order', () => {
    const a = row({ score: 8, correct: 4, incorrect: 2 });
    const b = row({ score: 8, correct: 5, incorrect: 3 });
    const c = row({ score: 8, correct: 5, incorrect: 1 });
    expect(
      ranksOf([a, b, c], ['MORE_CORRECT', 'FEWER_INCORRECT']).get(c.evaluationId)?.overallRank,
    ).toBe(1);
    const ranks = ranksOf([a, b, c], ['MORE_CORRECT', 'FEWER_INCORRECT']);
    expect([a, b, c].map((r) => ranks.get(r.evaluationId)?.overallRank)).toEqual([3, 2, 1]);
    // Without breakers they share the rank.
    expect([a, b, c].map((r) => ranksOf([a, b, c]).get(r.evaluationId)?.overallRank)).toEqual([
      1, 1, 1,
    ]);
  });

  it('supports earlier submission and higher section score as tie-breakers', () => {
    const early = row({
      score: 8,
      submittedAt: new Date('2026-10-30T09:00:00Z'),
      sectionScores: [3, 5],
    });
    const late = row({
      score: 8,
      submittedAt: new Date('2026-10-30T09:30:00Z'),
      sectionScores: [6, 2],
    });
    expect(
      ranksOf([late, early], ['EARLIER_SUBMISSION']).get(early.evaluationId)?.overallRank,
    ).toBe(1);
    expect(
      ranksOf([late, early], ['HIGHER_SECTION_SCORE']).get(late.evaluationId)?.overallRank,
    ).toBe(1);
    expect(
      ranksOf([late, early], ['HIGHER_SECTION_SCORE']).get(early.evaluationId)?.overallRank,
    ).toBe(2);
  });

  it('ranks inside the category and the school separately, and leaves unknown groups empty', () => {
    const rows = [
      row({ score: 10, categoryId: 'c1', schoolId: 's1' }),
      row({ score: 9, categoryId: 'c1', schoolId: 's2' }),
      row({ score: 8, categoryId: 'c2', schoolId: 's1' }),
      row({ score: 7, categoryId: null, schoolId: null }),
    ];
    const ranks = ranksOf(rows);
    const at = (index: number) => ranks.get(rows[index]?.evaluationId ?? '');
    expect(at(0)).toMatchObject({
      overallRank: 1,
      categoryRank: 1,
      categoryTotal: 2,
      schoolRank: 1,
      schoolTotal: 2,
    });
    expect(at(1)).toMatchObject({ overallRank: 2, categoryRank: 2, schoolRank: 1, schoolTotal: 1 });
    expect(at(2)).toMatchObject({
      overallRank: 3,
      categoryRank: 1,
      categoryTotal: 1,
      schoolRank: 2,
    });
    expect(at(3)).toMatchObject({ overallRank: 4, categoryRank: null, schoolRank: null });
  });

  it('computes the percentile as the share of scores at or below the score', () => {
    const rows = [row({ score: 10 }), row({ score: 8 }), row({ score: 8 }), row({ score: 2 })];
    const ranks = ranksOf(rows);
    expect(rows.map((r) => ranks.get(r.evaluationId)?.percentile)).toEqual([100, 75, 75, 25]);
    const only = row();
    expect(ranksOf([only]).get(only.evaluationId)?.percentile).toBe(100);
  });
});

describe('retry backoff', () => {
  it('doubles from 15 seconds, caps at 15 minutes and adds at most 25% jitter', () => {
    const none = () => 0;
    expect(backoffMs(1, none)).toBe(15_000);
    expect(backoffMs(2, none)).toBe(30_000);
    expect(backoffMs(3, none)).toBe(60_000);
    expect(backoffMs(20, none)).toBe(15 * 60_000);
    expect(backoffMs(1, () => 1)).toBe(18_750);
  });
});

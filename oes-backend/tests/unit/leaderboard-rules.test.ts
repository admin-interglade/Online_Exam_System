import { describe, expect, it } from 'vitest';

import { isSafeDeletePattern, isValidCacheKey } from '../../src/common/cache/cache-keys.js';
import { CacheKeys, categoryOf } from '../../src/common/cache/index.js';
import {
  DEFAULT_RULES,
  displayName,
  maskName,
  normalizeRules,
  type RankingRule,
  type RankInput,
  rankStudents,
  readStoredRules,
  ruleIssues,
  sectionPositionsOf,
} from '../../src/modules/leaderboard/leaderboard.rules.js';

const input = (studentId: string, overrides: Partial<RankInput> = {}): RankInput => ({
  studentId,
  score: 100,
  percentage: 50,
  timeTakenSeconds: 1_800,
  submittedAt: 1_000,
  sectionScores: new Map(),
  schoolId: 'school-a',
  categoryId: 'cat-1',
  region: 'Maharashtra',
  ...overrides,
});

const order = (inputs: RankInput[], rules: readonly RankingRule[] = DEFAULT_RULES) =>
  rankStudents(inputs, normalizeRules(rules)).map((entry) => entry.studentId);

describe('leaderboard ranking', () => {
  it('orders by score, then lower time taken, then earlier submission', () => {
    const ranked = order([
      input('s1', { score: 90 }),
      input('s2', { score: 95, timeTakenSeconds: 2_000 }),
      input('s3', { score: 95, timeTakenSeconds: 1_500 }),
      input('s4', { score: 95, timeTakenSeconds: 1_500, submittedAt: 500 }),
    ]);
    expect(ranked).toEqual(['s4', 's3', 's2', 's1']);
  });

  it('gives unique ranks: the student id is the final deterministic tie-breaker', () => {
    const inputs = [input('c'), input('a'), input('b')];
    const ranked = rankStudents(inputs, normalizeRules(DEFAULT_RULES));
    expect(ranked.map((entry) => [entry.studentId, entry.overallRank])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    // Same data in another order: the same ranks (deterministic, idempotent recalculation).
    const again = rankStudents([...inputs].reverse(), normalizeRules(DEFAULT_RULES));
    expect(again).toEqual(ranked);
  });

  it('sorts missing values last whatever the direction', () => {
    const ranked = order([
      input('late', { timeTakenSeconds: null }),
      input('fast', { timeTakenSeconds: 100 }),
    ]);
    expect(ranked).toEqual(['fast', 'late']);
  });

  it('applies configured section-score and percentage rules', () => {
    const rules: RankingRule[] = [
      { field: 'PERCENTAGE', direction: 'DESC', priority: 1 },
      { field: 'SECTION_SCORE', direction: 'DESC', priority: 2, sectionPosition: 2 },
    ];
    const ranked = order(
      [
        input('a', { sectionScores: new Map([[2, 10]]) }),
        input('b', { sectionScores: new Map([[2, 30]]) }),
        input('c', { percentage: 60 }),
      ],
      rules,
    );
    expect(ranked).toEqual(['c', 'b', 'a']);
    expect(sectionPositionsOf(normalizeRules(rules))).toEqual([2]);
  });

  it('pre-calculates school, category and region ranks in the same order', () => {
    const ranked = rankStudents(
      [
        input('a', { score: 300, schoolId: 'x', categoryId: 'c1', region: 'Goa' }),
        input('b', { score: 200, schoolId: 'y', categoryId: 'c1', region: 'Goa' }),
        input('c', { score: 100, schoolId: 'x', categoryId: 'c2', region: null }),
      ],
      normalizeRules(DEFAULT_RULES),
    );
    expect(ranked).toEqual([
      expect.objectContaining({ studentId: 'a', schoolRank: 1, categoryRank: 1, regionRank: 1 }),
      expect.objectContaining({ studentId: 'b', schoolRank: 1, categoryRank: 2, regionRank: 2 }),
      expect.objectContaining({ studentId: 'c', schoolRank: 2, categoryRank: 1, regionRank: null }),
    ]);
  });

  it('computes the percentile as the share scoring at or below the student', () => {
    const ranked = rankStudents(
      [input('a', { score: 10 }), input('b', { score: 20 }), input('c', { score: 20 })],
      normalizeRules(DEFAULT_RULES),
    );
    const byId = Object.fromEntries(ranked.map((entry) => [entry.studentId, entry.percentile]));
    expect(byId).toEqual({ a: 33.33, b: 100, c: 100 });
  });
});

describe('leaderboard rule validation', () => {
  it('accepts the defaults', () => {
    expect(ruleIssues(DEFAULT_RULES)).toEqual([]);
  });

  it('refuses duplicate priorities, duplicate fields and a missing score field', () => {
    const issues = ruleIssues([
      { field: 'TIME_TAKEN', direction: 'ASC', priority: 1 },
      { field: 'TIME_TAKEN', direction: 'DESC', priority: 1 },
    ]);
    expect(issues.map((issue) => issue.issue)).toEqual(
      expect.arrayContaining([
        'Each rule needs a different priority.',
        'This rule is already set.',
        'Include TOTAL_SCORE or PERCENTAGE.',
      ]),
    );
  });

  it('needs a section for SECTION_SCORE and refuses one elsewhere', () => {
    const issues = ruleIssues([
      { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1, sectionPosition: 1 },
      { field: 'SECTION_SCORE', direction: 'DESC', priority: 2 },
    ]);
    expect(issues.map((issue) => issue.field)).toEqual([
      'rules.0.sectionPosition',
      'rules.1.sectionPosition',
    ]);
  });

  it('allows two section rules for different sections', () => {
    expect(
      ruleIssues([
        { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
        { field: 'SECTION_SCORE', direction: 'DESC', priority: 2, sectionPosition: 1 },
        { field: 'SECTION_SCORE', direction: 'DESC', priority: 3, sectionPosition: 2 },
      ]),
    ).toEqual([]);
  });

  it('reads stored rules in priority order and falls back to the defaults when broken', () => {
    expect(
      readStoredRules([
        { field: 'TIME_TAKEN', direction: 'ASC', priority: 2 },
        { field: 'TOTAL_SCORE', direction: 'DESC', priority: 1 },
      ]).map((rule) => rule.field),
    ).toEqual(['TOTAL_SCORE', 'TIME_TAKEN']);
    expect(readStoredRules('not rules')).toEqual(normalizeRules(DEFAULT_RULES));
  });
});

describe('leaderboard name privacy', () => {
  it('masks every word', () => {
    expect(maskName('Tejas Patil')).toBe('Te*** Pa***');
    expect(maskName('  Al   B  ')).toBe('A*** B***');
    expect(maskName('')).toBe('***');
  });

  it('masks by characters, not UTF-16 units', () => {
    expect(maskName('Ānanya')).toBe('Ān***');
  });

  it('shows the full name only in FULL mode', () => {
    expect(displayName(' Tejas Patil ', 'FULL')).toBe('Tejas Patil');
    expect(displayName('Tejas Patil', 'MASKED')).toBe('Te*** Pa***');
  });
});

describe('leaderboard cache keys', () => {
  const SNAPSHOT = '0e9f9c1e-5f43-4c3a-9d0b-7a1f2f3e4d5c';

  it('builds valid, filter-hashed page keys in the leaderboard category', () => {
    const key = CacheKeys.leaderboardPage(SNAPSHOT, { scope: 'OVERALL', page: 1, pageSize: 20 });
    expect(isValidCacheKey(key)).toBe(true);
    expect(categoryOf(key)).toBe('leaderboard');
    expect(key).not.toContain('OVERALL');
    expect(CacheKeys.leaderboardPage(SNAPSHOT, { page: 1, scope: 'OVERALL', pageSize: 20 })).toBe(
      key,
    );
    expect(
      CacheKeys.leaderboardPage(SNAPSHOT, { scope: 'OVERALL', page: 2, pageSize: 20 }),
    ).not.toBe(key);
  });

  it('invalidates one snapshot only', () => {
    expect(isSafeDeletePattern(CacheKeys.leaderboardSnapshotPattern(SNAPSHOT))).toBe(true);
  });
});

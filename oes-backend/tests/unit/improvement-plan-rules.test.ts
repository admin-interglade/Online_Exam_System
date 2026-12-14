import { describe, expect, it } from 'vitest';

import {
  defaultRecommendationStrategy,
  pickForTopic,
} from '../../src/modules/improvement-plan/improvement-plan.recommendation.js';
import {
  autoRefreshDue,
  buildPlanTopics,
  choosePool,
  classifyScore,
  crossedMilestone,
  evaluateActivity,
  hasNewActivity,
  matchTaxonomy,
  materialState,
  nextDifficulty,
  overallProgress,
  percentageOf,
  reRankTopic,
  resolveImprovementConfig,
  summarizePractice,
  topicProgress,
  unavailableReason,
} from '../../src/modules/improvement-plan/improvement-plan.rules.js';
import {
  DEFAULT_IMPROVEMENT_PLAN_CONFIG,
  IMPROVEMENT_PLAN_CONFIG_SETTING,
  improvementConfigIssue,
} from '../../src/modules/system-settings/index.js';

const T = { weakThresholdPercentage: 60, criticalThresholdPercentage: 40 };
const NOW = new Date('2026-12-18T10:00:00Z');
const secondsLater = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

describe('improvement plan: classification', () => {
  it('classifies at the 40 and 60 boundaries', () => {
    expect(classifyScore(60, T)).toBe('STRONG');
    expect(classifyScore(59.99, T)).toBe('NEEDS_IMPROVEMENT');
    expect(classifyScore(40, T)).toBe('NEEDS_IMPROVEMENT');
    expect(classifyScore(39.99, T)).toBe('PRIORITY');
    expect(classifyScore(0, T)).toBe('PRIORITY');
    expect(classifyScore(100, T)).toBe('STRONG');
  });

  it('computes clamped percentages and never divides by zero', () => {
    expect(percentageOf(1, 3)).toBe(33.33);
    expect(percentageOf(5, 4)).toBe(100);
    expect(percentageOf(-2, 4)).toBe(0);
    expect(percentageOf(3, 0)).toBe(0);
  });

  it('builds plan topics: weak topics, strong sections as strengths, urgency order', () => {
    const built = buildPlanTopics(
      [
        { name: 'Numbers', percentage: 25 },
        { name: 'Logic', percentage: 90 },
        { name: 'Puzzles', percentage: 45 },
      ],
      [
        { sectionName: 'Numbers', topicName: 'Addition', percentage: 0 },
        { sectionName: 'Numbers', topicName: 'Subtraction', percentage: 50 },
        { sectionName: 'Numbers', topicName: 'Counting', percentage: 80 },
      ],
      T,
    );
    expect(built.strengths).toEqual([{ sectionName: 'Logic', scorePercentage: 90 }]);
    expect(built.topics.map((topic) => [topic.topicName, topic.priority])).toEqual([
      ['Addition', 'HIGH'],
      ['Puzzles', 'MEDIUM'],
      ['Subtraction', 'MEDIUM'],
    ]);
    expect(built.topics.find((topic) => topic.topicName === 'Puzzles')?.isSectionLevel).toBe(true);
  });

  it('always gives a student who did not qualify something to work on', () => {
    const built = buildPlanTopics(
      [
        { name: 'A', percentage: 70 },
        { name: 'B', percentage: 65 },
      ],
      [],
      T,
    );
    expect(built.topics).toHaveLength(1);
    expect(built.topics[0]).toMatchObject({ topicName: 'B', priority: 'MEDIUM' });
    expect(built.strengths.map((item) => item.sectionName)).toEqual(['A']);
  });
});

describe('improvement plan: configuration', () => {
  it('validates 0 < critical < weak <= 100 and target >= weak', () => {
    expect(improvementConfigIssue(DEFAULT_IMPROVEMENT_PLAN_CONFIG)).toBeNull();
    const base = DEFAULT_IMPROVEMENT_PLAN_CONFIG;
    expect(improvementConfigIssue({ ...base, criticalThresholdPercentage: 0 })).not.toBeNull();
    expect(
      improvementConfigIssue({
        ...base,
        criticalThresholdPercentage: 60,
        weakThresholdPercentage: 60,
      }),
    ).not.toBeNull();
    expect(improvementConfigIssue({ ...base, weakThresholdPercentage: 101 })).not.toBeNull();
    expect(improvementConfigIssue({ ...base, targetScorePercentage: 50 })).not.toBeNull();
  });

  it('merges defaults, stored values and the level override, falling back when invalid', () => {
    const level = '0193a7c0-0000-7000-8000-0000000000aa';
    expect(resolveImprovementConfig(undefined, level)).toEqual(DEFAULT_IMPROVEMENT_PLAN_CONFIG);
    expect(
      resolveImprovementConfig(
        { weakThresholdPercentage: 70, byLevel: { [level]: { targetScorePercentage: 90 } } },
        level,
      ),
    ).toMatchObject({ weakThresholdPercentage: 70, targetScorePercentage: 90 });
    expect(
      resolveImprovementConfig({ weakThresholdPercentage: 70 }, null).targetScorePercentage,
    ).toBe(70);
    // critical 80 > weak 60: nonsense, so the defaults apply.
    expect(resolveImprovementConfig({ criticalThresholdPercentage: 80 }, null)).toEqual(
      DEFAULT_IMPROVEMENT_PLAN_CONFIG,
    );
  });

  it('rejects an invalid stored setting and unknown keys', () => {
    const schema = IMPROVEMENT_PLAN_CONFIG_SETTING.schema;
    expect(schema.safeParse({ weakThresholdPercentage: 70 }).success).toBe(true);
    expect(schema.safeParse({ criticalThresholdPercentage: 70 }).success).toBe(false);
    expect(schema.safeParse({ unknown: 1 }).success).toBe(false);
  });
});

describe('improvement plan: taxonomy and availability', () => {
  const taxonomy = {
    sections: [
      { id: 's1', name: 'Numbers' },
      { id: 's2', name: 'Logic' },
    ],
    topics: [
      { id: 't1', sectionId: 's1', name: 'Addition' },
      { id: 't2', sectionId: 's2', name: 'Patterns' },
    ],
  };
  const draft = (sectionName: string, topicName: string, isSectionLevel = false) => ({
    key: 'k',
    sectionName,
    topicName,
    isSectionLevel,
    previousScore: 10,
    classification: 'PRIORITY' as const,
    priority: 'HIGH' as const,
  });

  it('matches by trimmed, case-insensitive name and guesses nothing', () => {
    expect(matchTaxonomy(draft(' numbers ', 'ADDITION'), taxonomy)).toMatchObject({
      topicId: 't1',
      sectionId: 's1',
      mapped: true,
    });
    expect(matchTaxonomy(draft('Numbers', 'Fractions'), taxonomy)).toMatchObject({
      topicId: null,
      mapped: false,
    });
    expect(matchTaxonomy(draft('Logic', 'Logic', true), taxonomy)).toMatchObject({
      sectionId: 's2',
      mapped: true,
    });
    expect(matchTaxonomy(draft('Geometry', 'Geometry', true), taxonomy).mapped).toBe(false);
  });

  it('explains why a student has no plan', () => {
    const attempt = (levelSequence: number, resultStatus: string | null, q: string | null) => ({
      levelSequence,
      resultStatus,
      qualificationStatus: q,
    });
    expect(unavailableReason([])).toBe('NO_RESULT');
    expect(unavailableReason([attempt(2, 'PUBLISHED', 'NOT_QUALIFIED')])).toBe('NOT_LEVEL_1');
    expect(unavailableReason([attempt(1, 'PROVISIONAL', 'NOT_QUALIFIED')])).toBe('NOT_PUBLISHED');
    expect(unavailableReason([attempt(1, 'PUBLISHED', 'QUALIFIED')])).toBe('QUALIFIED');
  });
});

describe('improvement plan: progress', () => {
  it('blends practice (70) and materials (30) per topic', () => {
    const base = {
      previousScore: 20,
      targetScore: 70,
      bestPractice: 45,
      hasTests: true,
      materialsTotal: 2,
      materialsCompleted: 1,
    };
    // practice = (45-20)/(70-20) = 0.5; materials = 0.5
    expect(topicProgress(base)).toBe(50);
    expect(topicProgress({ ...base, bestPractice: 70, materialsCompleted: 0 })).toBe(70);
    expect(topicProgress({ ...base, bestPractice: null, materialsCompleted: 2 })).toBe(30);
    expect(topicProgress({ ...base, hasTests: false, bestPractice: null })).toBe(50);
    expect(topicProgress({ ...base, materialsTotal: 0, materialsCompleted: 0 })).toBe(50);
    expect(
      topicProgress({ ...base, hasTests: false, materialsTotal: 0, materialsCompleted: 0 }),
    ).toBe(0);
    expect(topicProgress({ ...base, bestPractice: 10 })).toBe(15);
    expect(topicProgress({ ...base, achieved: true })).toBe(100);
  });

  it('averages the three components and leaves out the ones with nothing to measure', () => {
    expect(
      overallProgress({
        materials: { completed: 1, total: 2 },
        practice: { completed: 0, total: 2 },
        topicProgress: [50, 100],
      }),
    ).toEqual({ materials: 50, practice: 0, topicImprovement: 75, overall: 42 });
    expect(
      overallProgress({
        materials: { completed: 0, total: 0 },
        practice: { completed: 2, total: 2 },
        topicProgress: [100],
      }).overall,
    ).toBe(100);
    expect(
      overallProgress({
        materials: { completed: 0, total: 0 },
        practice: { completed: 0, total: 0 },
        topicProgress: [],
      }).overall,
    ).toBe(0);
  });

  it('summarizes practice results and the milestones', () => {
    expect(summarizePractice([])).toMatchObject({ testsCompleted: 0, bestScore: null });
    expect(summarizePractice([40])).toMatchObject({ improvement: null, latestScore: 40 });
    expect(summarizePractice([40, 70, 55])).toEqual({
      testsCompleted: 3,
      latestScore: 55,
      bestScore: 70,
      averageScore: 55,
      improvement: 15,
    });
    expect(crossedMilestone(49, 0)).toBeNull();
    expect(crossedMilestone(50, 0)).toBe(50);
    expect(crossedMilestone(50, 50)).toBeNull();
    expect(crossedMilestone(100, 50)).toBe(100);
    expect(crossedMilestone(100, 0)).toBe(100);
  });

  it('refreshes after enough new practice tests, and only when something changed', () => {
    expect(autoRefreshDue(1, 2)).toBe(false);
    expect(autoRefreshDue(2, 2)).toBe(true);
    const was = { progressCount: 1, completedMaterials: 1 };
    expect(hasNewActivity(was, was)).toBe(false);
    expect(hasNewActivity({ ...was, progressCount: 2 }, was)).toBe(true);
    expect(hasNewActivity({ ...was, completedMaterials: 2 }, was)).toBe(true);
  });

  it('re-ranks a topic from its best practice result', () => {
    const config = { weakThresholdPercentage: 60, targetScorePercentage: 70 };
    const high = { priority: 'HIGH' as const, status: 'IN_PROGRESS' as const };
    expect(reRankTopic(high, null, config)).toEqual(high);
    expect(reRankTopic(high, 30, config)).toEqual(high);
    expect(reRankTopic(high, 65, config)).toEqual({ priority: 'MEDIUM', status: 'IN_PROGRESS' });
    expect(reRankTopic(high, 70, config)).toEqual({ priority: 'HIGH', status: 'ACHIEVED' });
    const done = { priority: 'MEDIUM' as const, status: 'ACHIEVED' as const };
    expect(reRankTopic(done, 0, config)).toEqual(done);
  });
});

describe('improvement plan: material activity', () => {
  const article = { type: 'ARTICLE' };
  const open = (type = 'ARTICLE') => {
    const decision = evaluateActivity(null, { activityType: 'OPENED' }, { type }, NOW, 20);
    if (!decision.ok) throw new Error('open failed');
    return decision.next;
  };

  it('always accepts OPENED and never changes an existing activity by it', () => {
    const first = open();
    expect(first).toMatchObject({ type: 'OPENED', progress: 0 });
    const again = evaluateActivity(first, { activityType: 'OPENED' }, article, secondsLater(5), 20);
    expect(again).toMatchObject({ ok: true, changed: false });
  });

  it('rejects COMPLETED without an earlier open (a fabricated completion)', () => {
    const decision = evaluateActivity(null, { activityType: 'COMPLETED' }, article, NOW, 20);
    expect(decision.ok).toBe(false);
  });

  it('needs the minimum reading time for articles, PDFs and worksheets', () => {
    for (const type of ['ARTICLE', 'PDF', 'WORKSHEET']) {
      const current = open(type);
      expect(
        evaluateActivity(current, { activityType: 'COMPLETED' }, { type }, secondsLater(5), 20).ok,
      ).toBe(false);
      expect(
        evaluateActivity(current, { activityType: 'COMPLETED' }, { type }, secondsLater(20), 20),
      ).toMatchObject({ ok: true, changed: true, next: { type: 'COMPLETED', progress: 100 } });
    }
  });

  it('needs 90 percent for a video and cannot track a video link', () => {
    const video = open('VIDEO');
    const type = { type: 'VIDEO' };
    expect(
      evaluateActivity(video, { activityType: 'COMPLETED' }, type, secondsLater(600), 20).ok,
    ).toBe(false);
    const watched = evaluateActivity(
      video,
      { activityType: 'PROGRESS', progressPercentage: 92 },
      type,
      secondsLater(60),
      20,
    );
    if (!watched.ok) throw new Error('progress failed');
    expect(
      evaluateActivity(watched.next, { activityType: 'COMPLETED' }, type, secondsLater(61), 20).ok,
    ).toBe(true);
    const link = { type: 'VIDEO_LINK' };
    expect(
      evaluateActivity(
        open('VIDEO_LINK'),
        { activityType: 'PROGRESS', progressPercentage: 50 },
        link,
        secondsLater(30),
        20,
      ).ok,
    ).toBe(false);
    expect(
      evaluateActivity(
        open('VIDEO_LINK'),
        { activityType: 'COMPLETED' },
        link,
        secondsLater(30),
        20,
      ).ok,
    ).toBe(true);
  });

  it('never lowers progress and ignores a repeated COMPLETED', () => {
    const started = evaluateActivity(
      open(),
      { activityType: 'PROGRESS', progressPercentage: 60 },
      article,
      secondsLater(1),
      20,
    );
    if (!started.ok) throw new Error('progress failed');
    const lower = evaluateActivity(
      started.next,
      { activityType: 'PROGRESS', progressPercentage: 10 },
      article,
      secondsLater(2),
      20,
    );
    expect(lower).toMatchObject({ ok: true, next: { progress: 60 } });
    const done = evaluateActivity(
      started.next,
      { activityType: 'COMPLETED' },
      article,
      secondsLater(30),
      20,
    );
    if (!done.ok) throw new Error('complete failed');
    expect(
      evaluateActivity(done.next, { activityType: 'COMPLETED' }, article, secondsLater(99), 20),
    ).toMatchObject({ ok: true, changed: false });
    expect(materialState(done.next)).toEqual({ state: 'COMPLETED', viewed: true, completed: true });
    expect(materialState(null)).toEqual({ state: 'NOT_STARTED', viewed: false, completed: false });
    expect(materialState(started.next).state).toBe('STARTED');
  });
});

describe('improvement plan: recommendations', () => {
  const material = (id: string, difficulty: 'EASY' | 'MEDIUM' | 'HARD' | null, day: number) => ({
    materialId: id,
    title: id,
    difficulty,
    publishedAt: new Date(Date.UTC(2026, 0, day)),
  });
  const topic = (
    overrides: Partial<Parameters<typeof pickForTopic>[0]> = {},
  ): Parameters<typeof pickForTopic>[0] => ({
    topicKey: 'a',
    topicName: 'Addition',
    priority: 'HIGH',
    previousScore: 10,
    candidates: [],
    existing: [],
    maxMaterialsPerTopic: 3,
    ...overrides,
  });

  it('starts with the easiest tier, newest first, and holds harder ones back', () => {
    const picked = pickForTopic(
      topic({
        candidates: [
          material('hard', 'HARD', 1),
          material('easy-old', 'EASY', 1),
          material('easy-new', 'EASY', 5),
          material('medium', 'MEDIUM', 3),
        ],
      }),
    );
    expect(picked.map((item) => item.materialId)).toEqual(['easy-new', 'easy-old']);
  });

  it('moves to the next tier only after the easier items are completed', () => {
    const candidates = [material('medium', 'MEDIUM', 3), material('hard', 'HARD', 4)];
    expect(
      pickForTopic(topic({ candidates, existing: [{ difficulty: 'EASY', status: 'STARTED' }] })),
    ).toEqual([]);
    expect(
      pickForTopic(
        topic({ candidates, existing: [{ difficulty: 'EASY', status: 'COMPLETED' }] }),
      ).map((item) => item.materialId),
    ).toEqual(['medium']);
  });

  it('respects the per-topic limit and ranks urgent topics first with continuing priorities', () => {
    expect(
      pickForTopic(
        topic({
          maxMaterialsPerTopic: 1,
          candidates: [material('a', 'EASY', 1), material('b', 'EASY', 2)],
        }),
      ),
    ).toHaveLength(1);
    const picks = defaultRecommendationStrategy.recommendMaterials(
      [
        topic({
          topicKey: 'low',
          priority: 'MEDIUM',
          previousScore: 50,
          candidates: [material('m1', 'EASY', 1)],
        }),
        topic({
          topicKey: 'high',
          priority: 'HIGH',
          previousScore: 5,
          candidates: [material('m2', 'EASY', 1)],
        }),
      ],
      4,
    );
    expect(picks.map((pick) => [pick.topicKey, pick.priority])).toEqual([
      ['high', 4],
      ['low', 5],
    ]);
    expect(picks[0]?.reason).toBe('Builds the basics of Addition');
  });

  it('progresses practice difficulty EASY to MEDIUM to HARD', () => {
    const strategy = defaultRecommendationStrategy;
    expect(strategy.desiredPracticeTests({ topicKey: 'a', priority: 'HIGH', tests: [] })).toEqual([
      'EASY',
      'MEDIUM',
    ]);
    expect(strategy.desiredPracticeTests({ topicKey: 'a', priority: 'MEDIUM', tests: [] })).toEqual(
      ['EASY'],
    );
    expect(
      strategy.desiredPracticeTests({
        topicKey: 'a',
        priority: 'MEDIUM',
        tests: [{ difficulty: 'EASY', completed: true }],
      }),
    ).toEqual(['MEDIUM']);
    expect(
      strategy.desiredPracticeTests({
        topicKey: 'a',
        priority: 'MEDIUM',
        tests: [
          { difficulty: 'EASY', completed: true },
          { difficulty: 'MEDIUM', completed: true },
        ],
      }),
    ).toEqual(['HARD']);
    expect(
      strategy.desiredPracticeTests({
        topicKey: 'a',
        priority: 'MEDIUM',
        tests: [{ difficulty: 'HARD', completed: true }],
      }),
    ).toEqual([]);
    expect(nextDifficulty('HARD')).toBeNull();
  });

  it('chooses the practice pool: topic, then wider scopes, with a minimum size', () => {
    const counts = {
      TOPIC: { total: 6, EASY: 5, MEDIUM: 1, HARD: 0 },
      SECTION: { total: 20, EASY: 4, MEDIUM: 10, HARD: 6 },
      CATEGORY: { total: 100, EASY: 40, MEDIUM: 40, HARD: 20 },
    };
    const scopes = ['TOPIC', 'SECTION', 'CATEGORY'] as const;
    expect(choosePool(counts, 'EASY', 5, scopes)).toEqual({
      scope: 'TOPIC',
      difficultyFilter: 'EASY',
      available: 5,
    });
    expect(choosePool(counts, 'MEDIUM', 5, scopes)).toEqual({
      scope: 'TOPIC',
      difficultyFilter: null,
      available: 6,
    });
    expect(choosePool(counts, 'HARD', 7, scopes)).toMatchObject({ scope: 'SECTION' });
    expect(choosePool({ TOPIC: counts.TOPIC }, 'HARD', 10, scopes)).toBeNull();
  });
});

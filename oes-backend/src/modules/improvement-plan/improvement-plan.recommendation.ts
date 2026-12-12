import { nextDifficulty } from './improvement-plan.rules.js';
import type { MaterialStatus, TestDifficulty, TopicPriority } from './improvement-plan.tables.js';

/**
 * Which materials and practice tests a plan recommends (docs/improvement-plan-api.md,
 * decisions 6 and 7). `RecommendationStrategy` is the seam: the rule engine below is the first
 * implementation, and a smarter one can replace it without touching the endpoints or the
 * service, which only call the interface.
 */

export type MaterialDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

export interface MaterialCandidate {
  readonly materialId: string;
  readonly title: string;
  /** Null = not rated: ranked with MEDIUM. */
  readonly difficulty: MaterialDifficulty | null;
  readonly publishedAt: Date | null;
}

export interface ExistingRecommendation {
  readonly difficulty: MaterialDifficulty | null;
  readonly status: MaterialStatus;
}

export interface TopicRecommendationInput {
  readonly topicKey: string;
  readonly topicName: string;
  readonly priority: TopicPriority;
  readonly previousScore: number;
  /** Visible, published, matching and not yet part of the plan. */
  readonly candidates: readonly MaterialCandidate[];
  /** What the plan already holds for the topic (completed ones included, replaced ones not). */
  readonly existing: readonly ExistingRecommendation[];
  readonly maxMaterialsPerTopic: number;
}

export interface MaterialPick {
  readonly topicKey: string;
  readonly materialId: string;
  /** 1 = the first thing to do, across the whole plan. */
  readonly priority: number;
  readonly reason: string;
}

export interface PracticePlanTopic {
  readonly topicKey: string;
  readonly priority: TopicPriority;
  readonly tests: readonly { difficulty: TestDifficulty; completed: boolean }[];
}

export interface RecommendationStrategy {
  readonly name: string;
  /** New material recommendations for the given topics, in the order to do them. */
  recommendMaterials(
    topics: readonly TopicRecommendationInput[],
    firstPriority: number,
  ): MaterialPick[];
  /** The practice test difficulties each topic should gain now. */
  desiredPracticeTests(topic: PracticePlanTopic): TestDifficulty[];
}

const RANK: Readonly<Record<MaterialDifficulty, number>> = { EASY: 0, MEDIUM: 1, HARD: 2 };
const rankOf = (difficulty: MaterialDifficulty | null) => RANK[difficulty ?? 'MEDIUM'];

function reasonFor(topicName: string, difficulty: MaterialDifficulty | null): string {
  switch (difficulty) {
    case 'EASY':
      return `Builds the basics of ${topicName}`;
    case 'HARD':
      return `Stretches your skills in ${topicName}`;
    default:
      return `Strengthens your understanding of ${topicName}`;
  }
}

/** Urgent topics first (HIGH before MEDIUM), then the lowest previous score. */
export function topicOrder(
  a: { priority: TopicPriority; previousScore: number; topicKey: string },
  b: { priority: TopicPriority; previousScore: number; topicKey: string },
): number {
  if (a.priority !== b.priority) return a.priority === 'HIGH' ? -1 : 1;
  if (a.previousScore !== b.previousScore) return a.previousScore - b.previousScore;
  return a.topicKey.localeCompare(b.topicKey);
}

/**
 * The materials of one topic: easiest first, a harder one only once the easier ones the plan holds
 * for the topic are completed (so the allowed difficulty never goes above the easiest unfinished
 * item), newest first within a difficulty, up to the free slots of `maxMaterialsPerTopic`.
 */
export function pickForTopic(topic: TopicRecommendationInput): MaterialCandidate[] {
  const pending = topic.existing.filter(
    (item) => item.status === 'RECOMMENDED' || item.status === 'STARTED',
  );
  const slots = topic.maxMaterialsPerTopic - pending.length;
  if (slots <= 0 || topic.candidates.length === 0) return [];
  const easiestCandidate = Math.min(...topic.candidates.map((item) => rankOf(item.difficulty)));
  const cap =
    pending.length > 0
      ? Math.min(...pending.map((item) => rankOf(item.difficulty)))
      : easiestCandidate;
  return topic.candidates
    .filter((item) => rankOf(item.difficulty) <= cap)
    .sort(
      (a, b) =>
        rankOf(a.difficulty) - rankOf(b.difficulty) ||
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) ||
        a.title.localeCompare(b.title) ||
        a.materialId.localeCompare(b.materialId),
    )
    .slice(0, slots);
}

export class RuleBasedRecommendationStrategy implements RecommendationStrategy {
  readonly name = 'rules-v1';

  recommendMaterials(
    topics: readonly TopicRecommendationInput[],
    firstPriority: number,
  ): MaterialPick[] {
    const picks: MaterialPick[] = [];
    let priority = firstPriority;
    const claimed = new Set<string>();
    for (const topic of [...topics].sort(topicOrder)) {
      const chosen = pickForTopic({
        ...topic,
        candidates: topic.candidates.filter((item) => !claimed.has(item.materialId)),
      });
      for (const item of chosen) {
        claimed.add(item.materialId);
        picks.push({
          topicKey: topic.topicKey,
          materialId: item.materialId,
          priority,
          reason: reasonFor(topic.topicName, item.difficulty),
        });
        priority += 1;
      }
    }
    return picks;
  }

  /**
   * First plan: an EASY test per topic, plus a MEDIUM one for HIGH priority topics. Later: the
   * next difficulty after each completed test, while it does not exist yet (EASY -> MEDIUM ->
   * HARD).
   */
  desiredPracticeTests(topic: PracticePlanTopic): TestDifficulty[] {
    if (topic.tests.length === 0) {
      return topic.priority === 'HIGH' ? ['EASY', 'MEDIUM'] : ['EASY'];
    }
    const have = new Set(topic.tests.map((test) => test.difficulty));
    const wanted: TestDifficulty[] = [];
    for (const test of topic.tests) {
      const next = test.completed ? nextDifficulty(test.difficulty) : null;
      if (next && !have.has(next) && !wanted.includes(next)) wanted.push(next);
    }
    return wanted;
  }
}

export const defaultRecommendationStrategy: RecommendationStrategy =
  new RuleBasedRecommendationStrategy();

import { DIFFICULTIES, MATERIAL_TYPES } from '@/constants/study-materials';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type ImprovementPlan,
  type MaterialProgress,
  NOT_AVAILABLE_REASONS,
  type NotAvailableReason,
  PLAN_STATUSES,
  type PlanMaterial,
  type PlanPracticeTest,
  type PlanProgress,
  type PlanStrength,
  type PlanSummary,
  type PlanTopic,
  type PracticeStart,
  type ProgressHistoryPoint,
  type Reattempt,
  type RefreshResult,
} from '@/types/improvement-plan';

/*
 * Strict readers for the improvement plan responses (docs/improvement-plan-api.md). A missing id,
 * status or number is a broken response and becomes an ApiError: a plan is never guessed.
 */

const PRIORITIES = ['HIGH', 'MEDIUM'] as const;
const TOPIC_STATUSES = ['IN_PROGRESS', 'ACHIEVED'] as const;
const MATERIAL_STATES = ['NOT_STARTED', 'STARTED', 'COMPLETED'] as const;
const PRACTICE_STATUSES = ['RECOMMENDED', 'IN_PROGRESS', 'COMPLETED'] as const;

/** A finite number; scores arrive with up to 2 decimals. */
function score(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

const nullable = <T>(value: unknown, read: (item: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

/** Text that may be empty (a section name can be a blank string from older data). */
function label(value: unknown): string {
  if (typeof value !== 'string') throw new ShapeError();
  return value;
}

function readExam(value: unknown) {
  const raw = record(value);
  return { id: text(raw.id), title: text(raw.title) };
}

function readTopic(value: unknown): PlanTopic {
  const raw = record(value);
  return {
    topicId: nullableText(raw.topicId),
    sectionId: nullableText(raw.sectionId),
    topicName: text(raw.topicName),
    sectionName: label(raw.sectionName),
    previousScore: score(raw.previousScore),
    priority: oneOf(raw.priority, PRIORITIES),
    targetScore: score(raw.targetScore),
    currentScore: nullable(raw.currentScore, score),
    progressPercentage: score(raw.progressPercentage),
    status: oneOf(raw.status, TOPIC_STATUSES),
    materialsCount: count(raw.materialsCount),
    practiceTestsCount: count(raw.practiceTestsCount),
  };
}

export function readMaterialProgress(value: unknown): MaterialProgress {
  const raw = record(value);
  return {
    state: oneOf(raw.state, MATERIAL_STATES),
    viewed: bool(raw.viewed),
    completed: bool(raw.completed),
    progressPercentage: score(raw.progressPercentage),
  };
}

function readMaterial(value: unknown): PlanMaterial {
  const raw = record(value);
  return {
    materialId: text(raw.materialId),
    title: text(raw.title),
    type: oneOf(raw.type, MATERIAL_TYPES),
    topic: nullableText(raw.topic),
    difficulty: nullable(raw.difficulty, (item) => oneOf(item, DIFFICULTIES)),
    priority: oneOf(raw.priority, PRIORITIES),
    reason: label(raw.reason),
    downloadAllowed: bool(raw.downloadAllowed),
    progress: readMaterialProgress(raw.progress),
  };
}

function readPractice(value: unknown): PlanPracticeTest {
  const raw = record(value);
  return {
    practiceTestId: text(raw.practiceTestId),
    title: text(raw.title),
    topic: nullableText(raw.topic),
    difficulty: oneOf(raw.difficulty, DIFFICULTIES),
    questionCount: count(raw.questionCount),
    durationMinutes: count(raw.durationMinutes),
    bestScore: nullable(raw.bestScore, score),
    attempts: count(raw.attempts),
    recommended: bool(raw.recommended),
    status: oneOf(raw.status, PRACTICE_STATUSES),
  };
}

function readStrength(value: unknown): PlanStrength {
  const raw = record(value);
  return { sectionName: text(raw.sectionName), scorePercentage: score(raw.scorePercentage) };
}

function readReattempt(value: unknown): Reattempt {
  const raw = record(value);
  return {
    possible: bool(raw.possible),
    nextExamId: nullableText(raw.nextExamId),
    nextExamStartsAt: nullableText(raw.nextExamStartsAt),
  };
}

function readPlan(value: unknown): ImprovementPlan {
  const raw = record(value);
  const progress = record(raw.progress);
  return {
    planId: text(raw.planId),
    version: count(raw.version),
    status: oneOf(raw.status, PLAN_STATUSES),
    generatedAt: text(raw.generatedAt),
    lastRefreshedAt: nullableText(raw.lastRefreshedAt),
    sourceExam: readExam(raw.sourceExam),
    sourceAttemptId: text(raw.sourceAttemptId),
    overallScore: score(raw.overallScore),
    targetScore: score(raw.targetScore),
    headline: label(raw.headline),
    strengths: list(raw.strengths).map(readStrength),
    priorityTopics: list(raw.priorityTopics).map(readTopic),
    recommendedMaterials: list(raw.recommendedMaterials).map(readMaterial),
    practiceTests: list(raw.practiceTests).map(readPractice),
    progress: {
      materialsViewed: count(progress.materialsViewed),
      materialsTotal: count(progress.materialsTotal),
      testsCompleted: count(progress.testsCompleted),
      testsTotal: count(progress.testsTotal),
      overall: score(progress.overall),
    },
    reattempt: readReattempt(raw.reattempt),
    unmappedTopics: raw.unmappedTopics === undefined ? [] : list(raw.unmappedTopics).map(text),
  };
}

export const parseImprovementPlan = (payload: unknown): ImprovementPlan =>
  parseEnvelope(payload, 'improvement plan', readPlan);

/** `data` is the plan view; `refreshed` sits next to its fields and defaults to true when absent. */
export const parseRefresh = (payload: unknown): RefreshResult =>
  parseEnvelope(payload, 'improvement plan refresh', (data) => {
    const raw = record(data);
    return {
      refreshed: raw.refreshed === undefined ? true : bool(raw.refreshed),
      plan: readPlan(raw),
    };
  });

export const parsePlanHistory = (payload: unknown): PlanSummary[] =>
  parseEnvelope(payload, 'improvement plan history', (data) =>
    list(data).map((item): PlanSummary => {
      const raw = record(item);
      return {
        planId: text(raw.planId),
        version: count(raw.version),
        status: oneOf(raw.status, PLAN_STATUSES),
        sourceAttemptId: text(raw.sourceAttemptId),
        sourceExam: readExam(raw.sourceExam),
        generatedAt: text(raw.generatedAt),
        overallScore: score(raw.overallScore),
        overallProgress: score(raw.overallProgress),
      };
    }),
  );

export const parsePlanProgress = (payload: unknown): PlanProgress =>
  parseEnvelope(payload, 'improvement plan progress', (data) => {
    const raw = record(data);
    const practice = record(raw.practice);
    const materials = record(raw.materials);
    const overall = record(raw.overall);
    return {
      practice: {
        testsCompleted: count(practice.testsCompleted),
        latestScore: nullable(practice.latestScore, score),
        bestScore: nullable(practice.bestScore, score),
        averageScore: nullable(practice.averageScore, score),
        improvement: nullable(practice.improvement, score),
      },
      materials: {
        viewed: count(materials.viewed),
        completed: count(materials.completed),
        totalRecommended: count(materials.totalRecommended),
      },
      overall: {
        materials: score(overall.materials),
        practice: score(overall.practice),
        topicImprovement: score(overall.topicImprovement),
        overall: score(overall.overall),
      },
    };
  });

export const parseProgressHistory = (payload: unknown): ProgressHistoryPoint[] =>
  parseEnvelope(payload, 'improvement plan history', (data) =>
    list(data).map((item): ProgressHistoryPoint => {
      const raw = record(item);
      return {
        date: text(raw.date),
        topic: text(raw.topic),
        topicId: nullableText(raw.topicId),
        score: score(raw.score),
        practiceTestId: text(raw.practiceTestId),
      };
    }),
  );

export const parsePracticeStart = (payload: unknown): PracticeStart =>
  parseEnvelope(payload, 'practice test start', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      practiceTestId: text(raw.practiceTestId),
      questionCount: count(raw.questionCount),
      durationMinutes: count(raw.durationMinutes),
      resumed: bool(raw.resumed),
      startedAt: text(raw.startedAt),
    };
  });

/** The activity answer is the material's `progress`, bare or wrapped as `{ progress }`. */
export const parseActivityProgress = (payload: unknown): MaterialProgress =>
  parseEnvelope(payload, 'material activity', (data) => {
    const raw = record(data);
    return readMaterialProgress(raw.progress ?? raw);
  });

/** The `reason` of a 404 IMPROVEMENT_PLAN_NOT_AVAILABLE body (top level or inside `details`). */
export function readNotAvailableReason(body: UnknownRecord | undefined): NotAvailableReason | null {
  if (!body) return null;
  const details = body.details;
  // The backend sends `details: [{ field: 'reason', issue: 'QUALIFIED' }]`.
  const fromList = Array.isArray(details)
    ? (details.find(
        (item): item is UnknownRecord =>
          typeof item === 'object' && item !== null && (item as UnknownRecord).field === 'reason',
      )?.issue as unknown)
    : undefined;
  const candidate =
    body.reason ??
    fromList ??
    (typeof details === 'object' && details !== null && !Array.isArray(details)
      ? (details as UnknownRecord).reason
      : undefined);
  return NOT_AVAILABLE_REASONS.find((known) => known === candidate) ?? null;
}

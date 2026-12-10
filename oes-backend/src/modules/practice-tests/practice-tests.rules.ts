import { createHash, randomBytes } from 'node:crypto';

/** Pure rules of practice tests (no database, no HTTP). */

/** The test shape when a category has no configuration of its own. */
export const DEFAULT_TEST_SHAPE = { totalQuestions: 30, timePerQuestionSeconds: 15 } as const;

/** Question types the practice runner can serve and grade. */
export const PRACTICE_QUESTION_TYPES = ['SINGLE_CHOICE', 'TRUE_FALSE', 'NUMERIC'] as const;
export type PracticeQuestionType = (typeof PRACTICE_QUESTION_TYPES)[number];

/** A CREATED attempt nobody began is dropped (EXPIRED) after this long. */
export const UNSTARTED_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;

export interface ConfigRow {
  readonly daily_limit: number | null;
  readonly limit_enabled: boolean;
  readonly total_questions: number | null;
  readonly time_per_question_seconds: number | null;
  readonly duration_seconds: number | null;
  readonly proctoring_enabled: boolean;
  readonly is_active: boolean;
}

export interface TestShape {
  readonly totalQuestions: number;
  readonly timePerQuestionSeconds: number;
  readonly durationSeconds: number;
  /** Off unless an authorized configuration turned it on for the category. */
  readonly proctoringEnabled: boolean;
}

/** The category's configured shape, else the built-in one. The duration defaults to the sum. */
export function testShape(config: ConfigRow | undefined): TestShape {
  const active = config?.is_active ? config : undefined;
  const totalQuestions = active?.total_questions ?? DEFAULT_TEST_SHAPE.totalQuestions;
  const timePerQuestionSeconds =
    active?.time_per_question_seconds ?? DEFAULT_TEST_SHAPE.timePerQuestionSeconds;
  return {
    totalQuestions,
    timePerQuestionSeconds,
    durationSeconds: active?.duration_seconds ?? totalQuestions * timePerQuestionSeconds,
    proctoringEnabled: active?.proctoring_enabled ?? false,
  };
}

/**
 * The daily limit that applies: the category's override when it is switched on and has a value
 * (0 allows no practice tests), otherwise the organization default.
 */
export function effectiveDailyLimit(defaultLimit: number, config: ConfigRow | undefined): number {
  if (config?.limit_enabled && config.daily_limit !== null) return config.daily_limit;
  return defaultLimit;
}

export function limitState(used: number, limit: number) {
  const attemptsUsedToday = Math.max(0, used);
  const remainingAttempts = Math.max(0, limit - attemptsUsedToday);
  return {
    dailyLimit: limit,
    attemptsUsedToday,
    remainingAttempts,
    limitReached: remainingAttempts === 0,
  };
}

/** Whole seconds left until `expiresAt` (never negative). */
export function secondsLeft(expiresAt: Date | null, now: Date): number {
  return expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)) : 0;
}

/**
 * Seconds left on the current question, from when the server started it. Null when questions
 * are not timed or no question is running. A reload therefore resumes the question's clock
 * instead of restarting it (M17).
 */
export function questionSecondsLeft(
  timePerQuestionSeconds: number,
  questionStartedAt: Date | null,
  now: Date,
): number | null {
  if (timePerQuestionSeconds <= 0 || !questionStartedAt) return null;
  const deadline = new Date(questionStartedAt.getTime() + timePerQuestionSeconds * 1000);
  return secondsLeft(deadline, now);
}

/** `2026-10-30T00:00:00+05:30`: the instant written in `timeZone`, with its UTC offset. */
export function isoInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'longOffset',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '00';
  const offset = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part('timeZoneName'));
  const zone = offset
    ? `${offset[1] ?? '+'}${(offset[2] ?? '0').padStart(2, '0')}:${offset[3] ?? '00'}`
    : '+00:00';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}${zone}`;
}

// --- answers ------------------------------------------------------------------------------------

/** A typed number: 12, -7, 0.25 or a fraction such as 1/2. Anything else is `null`. */
export function parseNumeric(text: string): number | null {
  const value = text.trim();
  if (/^-?\d{1,15}$/.test(value)) return Number(value);
  if (/^-?\d{1,15}\.\d{1,8}$/.test(value)) return Number(value);
  const fraction = /^(-?\d{1,15})\/(\d{1,15})$/.exec(value);
  if (fraction) {
    const denominator = Number(fraction[2]);
    return denominator === 0 ? null : Number(fraction[1]) / denominator;
  }
  return null;
}

const EPSILON = 1e-9;

/** The stored key of a NUMERIC question: `{ value, tolerance? }` (also what the import writes). */
export function isNumericKey(key: unknown): key is { value: number; tolerance?: number } {
  return (
    typeof key === 'object' &&
    key !== null &&
    typeof (key as { value?: unknown }).value === 'number' &&
    Number.isFinite((key as { value: number }).value)
  );
}

export function isNumericCorrect(
  key: { value: number; tolerance?: number },
  typed: number,
): boolean {
  return Math.abs(typed - key.value) <= Math.max(key.tolerance ?? 0, EPSILON);
}

/** Percentage of correct answers over ALL questions of the test, two decimals. */
export function scorePercentage(correct: number, total: number): number {
  return total <= 0 ? 0 : Math.round((correct / total) * 10_000) / 100;
}

/** SHA-256 hex of a secret or address: what is stored instead of the value itself. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** A new visitor secret: 256 random bits, URL-safe. Shown to the visitor once, never stored. */
export function newVisitorToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The header a visitor sends with the secret of their attempt. */
export const VISITOR_TOKEN_HEADER = 'x-practice-token';

/** True for a string that can be a visitor secret (so junk never reaches the database). */
export function isVisitorTokenShape(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/** Accuracy (percent) from which a rated topic is a strength, and below which it is a weakness. */
export const TOPIC_STRONG_ACCURACY = 80;
export const TOPIC_WEAK_ACCURACY = 60;

export type TopicLevel = 'STRONG' | 'AVERAGE' | 'WEAK' | 'INSUFFICIENT_DATA';

/** correct ÷ total as a percentage with 2 decimals; 0 when there are no questions. */
export function accuracyPercentage(correct: number, total: number): number {
  return total <= 0 ? 0 : Math.round((correct / total) * 10_000) / 100;
}

/**
 * Rates a topic. With fewer than `minQuestions` questions included the topic is never called
 * weak or strong: there is not enough data to say.
 */
export function topicLevel(
  accuracy: number,
  totalQuestions: number,
  minQuestions: number,
): TopicLevel {
  if (totalQuestions < minQuestions) return 'INSUFFICIENT_DATA';
  if (accuracy >= TOPIC_STRONG_ACCURACY) return 'STRONG';
  if (accuracy < TOPIC_WEAK_ACCURACY) return 'WEAK';
  return 'AVERAGE';
}

const LEVEL_ORDER: Readonly<Record<TopicLevel, number>> = {
  WEAK: 0,
  AVERAGE: 1,
  STRONG: 2,
  INSUFFICIENT_DATA: 3,
};

/** Rated topics first (weakest first), then the topics without enough data; names break ties. */
export function compareTopics(
  a: { level: TopicLevel; accuracyPercentage: number; topic: string },
  b: { level: TopicLevel; accuracyPercentage: number; topic: string },
): number {
  if (a.level === 'INSUFFICIENT_DATA' || b.level === 'INSUFFICIENT_DATA') {
    return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.topic.localeCompare(b.topic);
  }
  return a.accuracyPercentage - b.accuracyPercentage || a.topic.localeCompare(b.topic);
}

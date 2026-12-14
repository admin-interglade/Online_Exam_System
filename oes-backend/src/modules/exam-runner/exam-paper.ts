import { sql } from 'kysely';
import { z } from 'zod';

import {
  CacheKeys,
  type CacheService,
  type CacheTtlPolicy,
  paperTtlSeconds,
} from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { DbExecutor } from '../../database/transaction.js';
import {
  exclusionActive,
  planFixedPaper,
  type SelectionContext,
  type SelectionRecord,
  selectionRecord,
} from '../reattempt/index.js';

import {
  composeAttemptPaper,
  type ComposedQuestion,
  type ComposeInput,
  eligibleQuestion,
} from './exam-runner.composer.js';
import type { PaperQuestion, PaperQuestionContent } from './exam-runner.tables.js';

/**
 * Exam paper snapshots (docs/caching.md "Exam papers"). A paper is fixed once: pre-generated
 * before the exam by the pre-warm worker, or composed when the attempt starts. It is stored in
 * `exam_paper_snapshots` (PostgreSQL, the source of truth) and copied to Redis. An attempt keeps
 * the id of its snapshot, so a resume, a reload or a cache miss always serves the same paper and
 * never draws a new one.
 *
 * The cached and stored `content` is only what a student may see: type, stem and options (id and
 * text). Correctness, answer keys, explanations and marks never enter a snapshot.
 */

export interface PaperRef {
  readonly snapshotId: string;
  readonly examId: string;
  readonly paperVersion: number;
  readonly scope: 'COMMON' | 'STUDENT';
  readonly studentId: string | null;
}

/** The cache key of a snapshot: shared for a COMMON paper, per student (and paper) otherwise. */
export function paperCacheKey(ref: PaperRef): string {
  return ref.scope === 'COMMON' || ref.studentId === null
    ? CacheKeys.examPaperCommon(ref.examId, ref.paperVersion)
    : CacheKeys.examPaperStudent(ref.examId, ref.paperVersion, ref.studentId, ref.snapshotId);
}

const cachedPaperSchema = z.object({
  snapshotId: z.string(),
  content: z.array(
    z.object({
      questionId: z.string(),
      type: z.string(),
      stem: z.string(),
      options: z.array(z.object({ optionId: z.string(), text: z.string() })),
    }),
  ),
});
export type CachedPaper = z.infer<typeof cachedPaperSchema>;

/** The student-visible content of questions, in the order of `questionIds`. */
export async function loadPaperContent(
  db: DbExecutor,
  questionIds: readonly string[],
): Promise<PaperQuestionContent[]> {
  if (questionIds.length === 0) return [];
  const [questions, options] = await Promise.all([
    db
      .selectFrom('questions')
      .select(['id', 'type', 'stem'])
      .where('id', 'in', questionIds)
      .execute(),
    db
      .selectFrom('question_options')
      .select(['id', 'question_id', 'label'])
      .where('question_id', 'in', questionIds)
      .orderBy('question_id')
      .orderBy('position')
      .execute(),
  ]);
  const byId = new Map(questions.map((row) => [row.id, row]));
  return questionIds.map((questionId) => {
    const question = byId.get(questionId);
    if (!question) throw new Error(`question ${questionId} disappeared while composing a paper`);
    return {
      questionId,
      type: question.type,
      stem: question.stem,
      options: options
        .filter((option) => option.question_id === questionId)
        .map((option) => ({ optionId: option.id, text: option.label })),
    };
  });
}

function toPaperQuestions(questions: readonly ComposedQuestion[]): PaperQuestion[] {
  return questions.map((question) => ({ ...question }));
}

export interface NewSnapshot {
  readonly organizationId: string;
  readonly examId: string;
  readonly paperVersion: number;
  readonly scope: 'COMMON' | 'STUDENT';
  readonly studentId: string | null;
  readonly source: 'PREWARM' | 'START';
  readonly questions: readonly ComposedQuestion[];
}

export interface StoredSnapshot extends PaperRef {
  readonly questions: PaperQuestion[];
  readonly content: PaperQuestionContent[];
  readonly contentBytes: number;
}

/**
 * Persists a snapshot. A COMMON paper is created once per exam and version: a concurrent
 * creator's row wins and is returned. A STUDENT paper from the pre-warm worker is unique per
 * student while unconsumed (returns null when one already exists).
 */
export async function createSnapshot(
  db: DbExecutor,
  input: NewSnapshot,
): Promise<StoredSnapshot | null> {
  const content = await loadPaperContent(
    db,
    input.questions.map((question) => question.questionId),
  );
  const questions = toPaperQuestions(input.questions);
  const contentJson = JSON.stringify(content);
  const inserted = await db
    .insertInto('exam_paper_snapshots')
    .values({
      organization_id: input.organizationId,
      exam_id: input.examId,
      paper_version: input.paperVersion,
      scope: input.scope,
      student_id: input.studentId,
      attempt_id: null,
      source: input.source,
      questions: JSON.stringify(questions),
      content: contentJson,
      question_count: questions.length,
      content_bytes: Buffer.byteLength(contentJson),
    })
    .onConflict((oc) => oc.doNothing())
    .returning('id')
    .executeTakeFirst();
  if (inserted) {
    return {
      snapshotId: inserted.id,
      examId: input.examId,
      paperVersion: input.paperVersion,
      scope: input.scope,
      studentId: input.studentId,
      questions,
      content,
      contentBytes: Buffer.byteLength(contentJson),
    };
  }
  if (input.scope === 'COMMON') return commonSnapshot(db, input.examId, input.paperVersion);
  return null;
}

function toStored(row: {
  id: string;
  exam_id: string;
  paper_version: number;
  scope: 'COMMON' | 'STUDENT';
  student_id: string | null;
  questions: PaperQuestion[];
  content: PaperQuestionContent[];
  content_bytes: number;
}): StoredSnapshot {
  return {
    snapshotId: row.id,
    examId: row.exam_id,
    paperVersion: row.paper_version,
    scope: row.scope,
    studentId: row.student_id,
    questions: row.questions,
    content: row.content,
    contentBytes: row.content_bytes,
  };
}

const SNAPSHOT_COLUMNS = [
  'id',
  'exam_id',
  'paper_version',
  'scope',
  'student_id',
  'questions',
  'content',
  'content_bytes',
  'created_at',
] as const;

export async function commonSnapshot(
  db: DbExecutor,
  examId: string,
  paperVersion: number,
): Promise<StoredSnapshot | null> {
  const row = await db
    .selectFrom('exam_paper_snapshots')
    .select(SNAPSHOT_COLUMNS)
    .where('exam_id', '=', examId)
    .where('paper_version', '=', paperVersion)
    .where('scope', '=', 'COMMON')
    .executeTakeFirst();
  return row ? toStored(row) : null;
}

/**
 * Whether a stored paper may still be handed out: every question still eligible (active,
 * approved, gradable) and not edited after the snapshot was taken. A pre-generated paper that
 * fails is discarded and the attempt composes a fresh one, so a stale paper is never served.
 */
async function stillValid(
  db: DbExecutor,
  organizationId: string,
  questionIds: readonly string[],
  takenAt: Date,
): Promise<boolean> {
  if (questionIds.length === 0) return false;
  const row = await db
    .selectFrom('questions')
    .select((eb) => eb.fn.countAll<string>().as('valid'))
    .where('id', 'in', questionIds)
    .where('organization_id', '=', organizationId)
    .where('updated_at', '<=', takenAt)
    .where(eligibleQuestion)
    .executeTakeFirstOrThrow();
  return Number(row.valid) === new Set(questionIds).size;
}

export interface TakePaperInput extends ComposeInput {
  readonly studentId: string;
  readonly paperVersion: number;
}

export interface TakenPaper {
  readonly snapshot: StoredSnapshot;
  /** A pre-generated STUDENT paper: mark it consumed once the attempt row exists. */
  readonly consume: boolean;
  /** How the questions were selected (re-attempt policy), stored on the attempt; null without one. */
  readonly selection: SelectionRecord | null;
}

/**
 * A paper that is the same for everybody (the exam's own questions, a shared cached paper) may
 * repeat questions this student has seen. A re-attempt policy decides: strict refuses (409
 * INSUFFICIENT_NEW_QUESTIONS), limited reuse allows up to its limit and lists what repeats.
 */
function selectionOfFixedPaper(
  questionIds: readonly string[],
  context: SelectionContext | undefined,
): SelectionRecord | null {
  if (!context) return null;
  if (!exclusionActive(context)) return selectionRecord(context, []);
  const plan = planFixedPaper(questionIds, context);
  if (plan.kind === 'INSUFFICIENT') throw new AppError('INSUFFICIENT_NEW_QUESTIONS');
  return selectionRecord(context, plan.kind === 'REUSED' ? plan.reused : []);
}

/**
 * The paper for an attempt that is starting (inside the start transaction). Order of preference:
 * the exam's COMMON paper, the student's pre-generated paper, else a paper composed now (and
 * persisted). Null when the exam cannot be composed (EXAM_NOT_READY).
 *
 * A re-attempt selection (`input.selection`) is applied to every source, so a cached or
 * pre-generated paper that violates it is never served: a shared paper is checked against the
 * student's history, and a pre-generated paper that contains a question the student has seen is
 * retired in favour of one composed without it.
 */
export async function takePaperForAttempt(
  trx: DbExecutor,
  input: TakePaperInput,
): Promise<TakenPaper | null> {
  const validFor = async (snapshot: { questions: PaperQuestion[] }, takenAt: Date) =>
    stillValid(
      trx,
      input.organizationId,
      snapshot.questions.map((question) => question.questionId),
      takenAt,
    );

  const common = await trx
    .selectFrom('exam_paper_snapshots')
    .select(SNAPSHOT_COLUMNS)
    .where('exam_id', '=', input.examId)
    .where('paper_version', '=', input.paperVersion)
    .where('scope', '=', 'COMMON')
    .executeTakeFirst();
  if (common && (await validFor(common, common.created_at))) {
    return {
      snapshot: toStored(common),
      consume: false,
      selection: selectionOfFixedPaper(
        common.questions.map((question) => question.questionId),
        input.selection,
      ),
    };
  }

  const pendingOf = () =>
    trx
      .selectFrom('exam_paper_snapshots')
      .select(SNAPSHOT_COLUMNS)
      .where('exam_id', '=', input.examId)
      .where('paper_version', '=', input.paperVersion)
      .where('scope', '=', 'STUDENT')
      .where('student_id', '=', input.studentId)
      .where('consumed_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
  const pending = await pendingOf();
  if (pending) {
    const context = input.selection;
    const seenBefore =
      context !== undefined &&
      exclusionActive(context) &&
      pending.questions.some((question) => context.seen.has(question.questionId));
    if (!seenBefore && (await validFor(pending, pending.created_at))) {
      return {
        snapshot: toStored(pending),
        consume: true,
        selection: context ? selectionRecord(context, []) : null,
      };
    }
    // Stale, or it holds questions this student has seen: retire it (consumed without an
    // attempt) so a fresh paper can take its place.
    await trx
      .updateTable('exam_paper_snapshots')
      .set({ consumed_at: sql<Date>`now()` })
      .where('id', '=', pending.id)
      .execute();
  }

  const composed = await composeAttemptPaper(trx, input);
  if (!composed || composed.questions.length === 0) return null;
  // A fixed paper becomes the exam's COMMON snapshot, unless a stale one already holds that
  // version: then this attempt gets its own copy of the current questions.
  const scope = composed.fixed && !common ? 'COMMON' : 'STUDENT';
  const snapshot = await createSnapshot(trx, {
    organizationId: input.organizationId,
    examId: input.examId,
    paperVersion: input.paperVersion,
    scope,
    studentId: scope === 'COMMON' ? null : input.studentId,
    source: 'START',
    questions: composed.questions,
  });
  const selection = composed.fixed
    ? selectionOfFixedPaper(
        composed.questions.map((question) => question.questionId),
        input.selection,
      )
    : input.selection
      ? selectionRecord(input.selection, composed.reusedQuestionIds)
      : null;
  if (snapshot) return { snapshot, consume: scope === 'STUDENT', selection };
  // The pre-warm worker committed this student's paper in the meantime: use that one, unless it
  // holds questions this student has seen.
  const raced = await pendingOf();
  const context = input.selection;
  if (
    raced &&
    context &&
    exclusionActive(context) &&
    raced.questions.some((question) => context.seen.has(question.questionId))
  ) {
    return null;
  }
  return raced
    ? {
        snapshot: toStored(raced),
        consume: true,
        selection: context ? selectionRecord(context, []) : null,
      }
    : null;
}

/** Links a STUDENT paper to the attempt that uses it (once). */
export async function consumeSnapshot(
  trx: DbExecutor,
  snapshotId: string,
  attemptId: string,
): Promise<void> {
  await trx
    .updateTable('exam_paper_snapshots')
    .set({ attempt_id: attemptId, consumed_at: sql<Date>`now()` })
    .where('id', '=', snapshotId)
    .where('scope', '=', 'STUDENT')
    .execute();
}

export interface PaperReaderDeps {
  readonly db: DbExecutor;
  readonly cache: CacheService | undefined;
  readonly ttl: CacheTtlPolicy | undefined;
}

/**
 * The student-visible content of an attempt's paper: Redis first, else the stored snapshot (and
 * Redis is repopulated). A cached entry for another snapshot is ignored, never served.
 */
export async function readPaperContent(
  deps: PaperReaderDeps,
  ref: PaperRef,
  validUntil: Date,
  now: Date,
): Promise<PaperQuestionContent[] | null> {
  const load = async (): Promise<CachedPaper | null> => {
    const row = await deps.db
      .selectFrom('exam_paper_snapshots')
      .select(['id', 'content'])
      .where('id', '=', ref.snapshotId)
      .executeTakeFirst();
    return row ? { snapshotId: row.id, content: row.content } : null;
  };
  if (!deps.cache || !deps.ttl) return (await load())?.content ?? null;

  const paper = await deps.cache.getOrSet(paperCacheKey(ref), load, {
    ttlSeconds: paperTtlSeconds(validUntil, now, deps.ttl),
    parse: (value) => cachedPaperSchema.parse(value),
    // Every student of a COMMON paper asks for the same key at the same minute.
    lock: ref.scope === 'COMMON',
  });
  if (paper && paper.snapshotId !== ref.snapshotId) {
    return (await load())?.content ?? null;
  }
  return paper?.content ?? null;
}

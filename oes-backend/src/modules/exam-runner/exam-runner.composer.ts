import { sql } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { DbExecutor } from '../../database/transaction.js';
import { exclusionActive, fillShortfall, type SelectionContext } from '../reattempt/index.js';

/**
 * Composes the questions of an attempt when it starts (docs/exam-runner-api.md, decision 1):
 * the exam's own `exam_questions` when it has any, else drawn from the question bank following
 * the template version's sections. Returns null when the exam cannot be composed (not ready).
 *
 * With a re-attempt `selection` (docs/reattempt-api.md, decision 10) the draw skips every question
 * the student has seen at this level; a section that is then too small is filled from the least
 * recently seen questions when the rule allows limited reuse (the reused ids are returned), else
 * the start is refused with INSUFFICIENT_NEW_QUESTIONS.
 */

export interface ComposedQuestion {
  questionId: string;
  position: number;
  sectionPosition: number;
  sectionName: string;
  marks: number;
  negativeMarks: number;
}

export interface ComposeInput {
  organizationId: string;
  examId: string;
  categoryId: string;
  examLevelId: string;
  templateVersionId: string | null;
  /** Question selection of a re-attempt (Level 1); absent for every other exam. */
  selection?: SelectionContext | undefined;
}

/** A question the runner can serve and grade (same bar as practice tests, plus approval). */
export const eligibleQuestion = sql<boolean>`(
  questions.is_active
  and questions.review_status = 'APPROVED'
  and (
    (questions.type = 'NUMERIC' and questions.answer_key is not null
      and jsonb_typeof(questions.answer_key -> 'value') = 'number')
    or (questions.type in ('SINGLE_CHOICE', 'TRUE_FALSE')
      and (select count(*) from question_options o where o.question_id = questions.id) >= 2
      and (select count(*) from question_options o
            where o.question_id = questions.id and o.is_correct) = 1)
  )
)`;
const eligible = eligibleQuestion;

/**
 * A composed paper. `fixed` = it came from the exam's own `exam_questions`, so every student gets
 * the same paper (one COMMON snapshot); otherwise it was drawn at random for one student.
 */
export interface ComposedPaper {
  readonly questions: ComposedQuestion[];
  readonly fixed: boolean;
  /** Seen questions that had to be served again (limited reuse only); empty otherwise. */
  readonly reusedQuestionIds: readonly string[];
}

export async function composeAttemptQuestions(
  db: DbExecutor,
  input: ComposeInput,
): Promise<ComposedQuestion[] | null> {
  return (await composeAttemptPaper(db, input))?.questions ?? null;
}

export async function composeAttemptPaper(
  db: DbExecutor,
  input: ComposeInput,
): Promise<ComposedPaper | null> {
  const fixed = await db
    .selectFrom('exam_questions as eq')
    .innerJoin('questions', 'questions.id', 'eq.question_id')
    .select(['eq.question_id', 'eq.position', 'eq.section', 'eq.marks', 'eq.negative_marks'])
    .where('eq.exam_id', '=', input.examId)
    .where('questions.organization_id', '=', input.organizationId)
    .where(eligible)
    .orderBy('eq.position')
    .execute();
  if (fixed.length > 0) {
    const sectionByName = new Map<string, number>();
    const questions = fixed.map((row, index) => {
      const name = (row.section ?? '').trim() || 'General';
      let sectionPosition = sectionByName.get(name);
      if (sectionPosition === undefined) {
        sectionPosition = sectionByName.size + 1;
        sectionByName.set(name, sectionPosition);
      }
      return {
        questionId: row.question_id,
        position: index + 1,
        sectionPosition,
        sectionName: name,
        marks: Number(row.marks),
        negativeMarks: Number(row.negative_marks),
      };
    });
    return { questions, fixed: true, reusedQuestionIds: [] };
  }
  if (!input.templateVersionId) return null;

  const version = await db
    .selectFrom('exam_template_versions')
    .select(['negative_marking_enabled', 'negative_marks'])
    .where('id', '=', input.templateVersionId)
    .executeTakeFirst();
  if (!version) return null;
  const negative =
    version.negative_marking_enabled && version.negative_marks !== null
      ? Number(version.negative_marks)
      : 0;
  const sections = await db
    .selectFrom('exam_template_sections')
    .selectAll()
    .where('version_id', '=', input.templateVersionId)
    .orderBy('position')
    .execute();
  if (sections.length === 0) return null;

  const used = new Set<string>();
  const result: ComposedQuestion[] = [];
  const { selection } = input;
  // Questions kept away from this student (never part of a normal draw).
  const excluded = exclusionActive(selection) && selection ? [...selection.seen.keys()] : [];
  const reused: string[] = [];
  for (const [index, section] of sections.entries()) {
    const topics = section.topics.map((topic) => topic.trim().toLowerCase()).filter(Boolean);
    /** The questions that fit this section, before any exclusion or difficulty. */
    const pool = () => {
      let query = db
        .selectFrom('questions')
        .select('questions.id')
        .where('organization_id', '=', input.organizationId)
        .where('category_id', '=', input.categoryId)
        .where((eb) =>
          eb.or([eb('exam_level_id', 'is', null), eb('exam_level_id', '=', input.examLevelId)]),
        )
        .where(eligible);
      if (topics.length > 0) {
        query = query.where(sql<boolean>`lower(btrim(questions.topic)) = any(${topics}::text[])`);
      }
      return query;
    };
    const draw = async (count: number, difficulty?: 'EASY' | 'MEDIUM' | 'HARD') => {
      if (count <= 0) return [];
      let query = pool();
      if (difficulty) query = query.where('difficulty', '=', difficulty);
      const blocked = [...used, ...excluded];
      if (blocked.length > 0) {
        query = query.where(sql<boolean>`questions.id <> all(${blocked}::uuid[])`);
      }
      const rows = await query
        .orderBy(sql`random()`)
        .limit(count)
        .execute();
      for (const row of rows) used.add(row.id);
      return rows.map((row) => row.id);
    };

    const chosen: string[] = [];
    chosen.push(...(await draw(section.easy_count ?? 0, 'EASY')));
    chosen.push(...(await draw(section.medium_count ?? 0, 'MEDIUM')));
    chosen.push(...(await draw(section.hard_count ?? 0, 'HARD')));
    chosen.push(...(await draw(section.question_count - chosen.length)));
    if (chosen.length < section.question_count && selection && excluded.length > 0) {
      // Too few new questions: the rule decides whether seen ones may fill the gap.
      const candidates = await pool()
        .where(sql<boolean>`questions.id = any(${excluded}::uuid[])`)
        .where(sql<boolean>`questions.id <> all(${[...used]}::uuid[])`)
        .execute();
      const plan = fillShortfall({
        shortfall: section.question_count - chosen.length,
        candidates: candidates.map((row) => ({
          questionId: row.id,
          lastSeenAt: selection.seen.get(row.id) ?? new Date(0),
        })),
        fallback: selection.fallback,
        limit: selection.limitedReuseCount,
        alreadyReused: reused.length,
      });
      if (plan.kind === 'NOT_READY') return null;
      if (plan.kind === 'INSUFFICIENT') throw new AppError('INSUFFICIENT_NEW_QUESTIONS');
      for (const id of plan.reused) {
        used.add(id);
        reused.push(id);
        chosen.push(id);
      }
    }
    if (chosen.length < section.question_count) return null;

    // The difficulty draws come in easy/medium/hard order; shuffle inside the section.
    const shuffled = chosen
      .slice(0, section.question_count)
      .map((id) => ({ id, order: Math.random() }))
      .sort((a, b) => a.order - b.order);
    for (const entry of shuffled) {
      result.push({
        questionId: entry.id,
        position: result.length + 1,
        sectionPosition: index + 1,
        sectionName: section.name.trim().slice(0, 100) || `Section ${String(index + 1)}`,
        marks: Number(section.marks_per_question),
        negativeMarks: negative,
      });
    }
  }
  return { questions: result, fixed: false, reusedQuestionIds: reused };
}

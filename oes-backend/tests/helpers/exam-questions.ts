import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';

import type { Database } from '../../src/database/schema.js';

export interface SeededQuestion {
  readonly id: string;
  readonly optionIds: string[];
  /** The correct option (choice questions), null for a numeric one. */
  readonly correctOptionId: string | null;
  readonly wrongOptionId: string | null;
}

/** An APPROVED, active question the exam runner can serve and grade. */
export async function createRunnerQuestion(
  db: Kysely<Database>,
  options: {
    organizationId: string;
    categoryId: string;
    examLevelId?: string | null;
    type?: 'SINGLE_CHOICE' | 'TRUE_FALSE' | 'NUMERIC';
    topic?: string | null;
    difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
    numericAnswer?: number;
  },
): Promise<SeededQuestion> {
  const type = options.type ?? 'SINGLE_CHOICE';
  const question = await db
    .insertInto('questions')
    .values({
      id: randomUUID(),
      organization_id: options.organizationId,
      category_id: options.categoryId,
      exam_level_id: options.examLevelId ?? null,
      type,
      stem: `Question ${randomUUID().slice(0, 8)}`,
      difficulty: options.difficulty ?? 'MEDIUM',
      topic: options.topic ?? null,
      default_marks: 1,
      answer_key:
        type === 'NUMERIC' ? JSON.stringify({ value: options.numericAnswer ?? 42 }) : null,
      review_status: 'APPROVED',
      is_active: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (type === 'NUMERIC') {
    return { id: question.id, optionIds: [], correctOptionId: null, wrongOptionId: null };
  }
  const labels = type === 'TRUE_FALSE' ? ['True', 'False'] : ['Alpha', 'Beta', 'Gamma', 'Delta'];
  const rows = await db
    .insertInto('question_options')
    .values(
      labels.map((label, index) => ({
        question_id: question.id,
        position: index + 1,
        label,
        is_correct: index === 0,
      })),
    )
    .returning(['id', 'position'])
    .execute();
  const sorted = [...rows].sort((a, b) => a.position - b.position);
  return {
    id: question.id,
    optionIds: sorted.map((row) => row.id),
    correctOptionId: sorted[0]?.id ?? null,
    wrongOptionId: sorted[1]?.id ?? null,
  };
}

/** Gives an exam its own fixed questions (one section per distinct `section`). */
export async function attachExamQuestions(
  db: Kysely<Database>,
  examId: string,
  questions: readonly { id: string; section?: string | null; marks?: number; negative?: number }[],
): Promise<void> {
  await db
    .insertInto('exam_questions')
    .values(
      questions.map((question, index) => ({
        exam_id: examId,
        question_id: question.id,
        position: index + 1,
        section: question.section ?? null,
        marks: question.marks ?? 1,
        negative_marks: question.negative ?? 0,
      })),
    )
    .execute();
}

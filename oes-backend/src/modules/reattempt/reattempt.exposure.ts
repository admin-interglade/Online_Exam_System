import type { DbExecutor } from '../../database/transaction.js';

import { ReattemptRepository } from './reattempt.repository.js';
import { resolveRule } from './reattempt.resolution.js';
import type { SelectionContext } from './reattempt.selection.js';

/**
 * What the exam runner needs when an attempt starts (docs/reattempt-api.md, decisions 9 and 10):
 * the questions to keep away from the student, and the exposure rows to write.
 */

/**
 * The selection policy and the questions the student has already seen at the exam's level, for
 * a Level 1 exam (the only level with rules); `undefined` for any other level. The rule is the
 * exam's own, else the level's, else the defaults. Read it inside the start transaction.
 */
export async function loadSelectionContext(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly studentId: string;
    readonly examId: string;
    readonly examLevelId: string;
    readonly levelSequence: number;
  },
): Promise<SelectionContext | undefined> {
  if (input.levelSequence !== 1) return undefined;
  const rule = await resolveRule(db, input.organizationId, input.examLevelId, input.examId);
  const seen = await new ReattemptRepository(db).seenQuestions(input.studentId, input.examLevelId);
  return {
    policy: rule.questionReusePolicy,
    fallback: rule.reuseFallback,
    limitedReuseCount: rule.limitedReuseCount,
    ruleId: rule.ruleId,
    ruleVersion: rule.version,
    seen,
  };
}

/**
 * Records every question delivered to the student in this attempt (answered or not), in the
 * transaction that inserts `exam_attempt_questions`. Written for every exam level.
 */
export async function recordQuestionExposures(
  trx: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly studentId: string;
    readonly examId: string;
    readonly attemptId: string;
    readonly examLevelId: string;
    readonly questions: readonly { readonly questionId: string; readonly sectionName: string }[];
    readonly now: Date;
  },
): Promise<void> {
  const repository = new ReattemptRepository(trx);
  const exposureNumber = await repository.nextExposureNumber(input.studentId, input.examLevelId);
  await repository.insertExposures(
    input.questions.map((question) => ({
      organizationId: input.organizationId,
      studentId: input.studentId,
      examId: input.examId,
      attemptId: input.attemptId,
      questionId: question.questionId,
      sectionName: question.sectionName,
      levelId: input.examLevelId,
      exposureNumber,
      exposedAt: input.now,
    })),
  );
}

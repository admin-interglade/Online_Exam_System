import type { DbExecutor } from '../../database/transaction.js';

import { type PracticePoolFilter, PracticeTestsRepository } from './practice-tests.repository.js';
import { testShape } from './practice-tests.rules.js';

/**
 * Read helpers other modules use through this module's `index.ts` (the improvement plan sizes
 * and describes its practice tests with them). They apply the same eligibility rules as the
 * practice runner: active, APPROVED questions of the category with a usable answer key.
 */

export interface PracticePoolCounts {
  readonly total: number;
  readonly EASY: number;
  readonly MEDIUM: number;
  readonly HARD: number;
}

/** How many questions a practice test of this category could draw from, narrowed by `filter`. */
export function countPracticePool(
  db: DbExecutor,
  organizationId: string,
  categoryId: string,
  filter?: PracticePoolFilter,
): Promise<PracticePoolCounts> {
  return new PracticeTestsRepository(db).poolCounts(organizationId, categoryId, filter);
}

/** Seconds a student gets per question in the category's practice test. */
export async function practiceSecondsPerQuestion(
  db: DbExecutor,
  organizationId: string,
  categoryId: string,
): Promise<number> {
  const config = await new PracticeTestsRepository(db).findConfig(organizationId, categoryId);
  return testShape(config).timePerQuestionSeconds;
}

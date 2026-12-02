import type { DbExecutor } from '../../database/transaction.js';

import { StudentCategoriesRepository } from './student-categories.repository.js';

export type CategoryReviewReason = 'NO_MATCHING_CATEGORY' | 'MULTIPLE_MATCHING_CATEGORIES';

/**
 * The outcome of matching a student to a category. Exactly one matching category is assigned.
 * No match, or an ambiguous configuration with several matches, is never guessed: the student
 * is flagged for an admin to review instead.
 */
export type CategoryResolution =
  | {
      readonly status: 'ASSIGNED';
      readonly category: { readonly id: string; readonly name: string };
    }
  | { readonly status: 'PENDING_REVIEW'; readonly reason: CategoryReviewReason };

/** Category rules. Category configuration (CRUD) belongs to a later Portal Admin ticket. */
export class StudentCategoriesService {
  /**
   * Resolves the category for an authoritative (server-computed) age and grade. Pass the
   * registration transaction so the lookup and the account insert are consistent.
   */
  async resolve(
    db: DbExecutor,
    organizationId: string,
    age: number,
    grade: number,
  ): Promise<CategoryResolution> {
    const matches = await new StudentCategoriesRepository(db).findMatching(
      organizationId,
      age,
      grade,
    );
    const [first] = matches;
    if (matches.length === 1 && first) return { status: 'ASSIGNED', category: first };
    return {
      status: 'PENDING_REVIEW',
      reason: matches.length === 0 ? 'NO_MATCHING_CATEGORY' : 'MULTIPLE_MATCHING_CATEGORIES',
    };
  }
}

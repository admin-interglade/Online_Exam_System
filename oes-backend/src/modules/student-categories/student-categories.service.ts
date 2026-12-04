import type { DbExecutor } from '../../database/transaction.js';

import { StudentCategoriesRepository } from './student-categories.repository.js';

export type CategoryReviewReason = 'NO_MATCHING_CATEGORY' | 'MULTIPLE_MATCHING_CATEGORIES';

export interface CategoryRange {
  readonly min_age: number;
  readonly max_age: number;
  readonly min_grade: number;
  readonly max_grade: number;
}

/**
 * The outcome of matching a student to a category. Exactly one matching category is assigned.
 * No match, or an ambiguous configuration with several matches, is never guessed: the student
 * is flagged for an admin to review instead.
 */
export type CategoryResolution =
  | {
      readonly status: 'ASSIGNED';
      readonly category: { readonly id: string; readonly name: string; readonly appliesTo: string };
    }
  | { readonly status: 'PENDING_REVIEW'; readonly reason: CategoryReviewReason };

export interface PublicCategory {
  readonly id: string;
  readonly name: string;
  /** Who the category is for, e.g. "Grades 5–7, ages 9–14". */
  readonly appliesTo: string;
}

const range = (low: number, high: number) =>
  low === high ? String(low) : `${String(low)}–${String(high)}`;

/** Human-readable audience of a category, built from its configured ranges. */
export function describeCategory(category: CategoryRange): string {
  const grades = category.min_grade === category.max_grade ? 'Grade' : 'Grades';
  return `${grades} ${range(category.min_grade, category.max_grade)}, ages ${range(category.min_age, category.max_age)}`;
}

/**
 * Picks the category among `matches`: the single one with the lowest priority. Several sharing
 * the lowest priority are ambiguous. Pure, so registration and the public eligibility checker
 * always agree.
 */
export function pickCategory<T extends { readonly priority: number }>(
  matches: readonly T[],
): { readonly kind: 'matched'; readonly category: T } | { readonly kind: 'none' | 'ambiguous' } {
  if (matches.length === 0) return { kind: 'none' };
  const best = Math.min(...matches.map((match) => match.priority));
  const top = matches.filter((match) => match.priority === best);
  const [only] = top;
  return top.length === 1 && only ? { kind: 'matched', category: only } : { kind: 'ambiguous' };
}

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
    const picked = pickCategory(matches);
    if (picked.kind === 'matched') {
      const { id, name } = picked.category;
      return {
        status: 'ASSIGNED',
        category: { id, name, appliesTo: describeCategory(picked.category) },
      };
    }
    return {
      status: 'PENDING_REVIEW',
      reason: picked.kind === 'none' ? 'NO_MATCHING_CATEGORY' : 'MULTIPLE_MATCHING_CATEGORIES',
    };
  }

  /**
   * A resolver for many students (bulk upload previews): the organization's active categories
   * are read once and matched in memory with exactly the rules of `resolve`.
   */
  async matcher(
    db: DbExecutor,
    organizationId: string,
  ): Promise<(age: number, grade: number) => CategoryResolution> {
    const categories = await new StudentCategoriesRepository(db).listActiveRanges(organizationId);
    return (age, grade) => {
      const matches = categories.filter(
        (category) =>
          category.min_age <= age &&
          category.max_age >= age &&
          category.min_grade <= grade &&
          category.max_grade >= grade,
      );
      const picked = pickCategory(matches);
      if (picked.kind === 'matched') {
        const { id, name } = picked.category;
        return {
          status: 'ASSIGNED',
          category: { id, name, appliesTo: describeCategory(picked.category) },
        };
      }
      return {
        status: 'PENDING_REVIEW',
        reason: picked.kind === 'none' ? 'NO_MATCHING_CATEGORY' : 'MULTIPLE_MATCHING_CATEGORIES',
      };
    };
  }

  /** Active categories as published on the public website (no internal fields). */
  async listPublic(db: DbExecutor, organizationId: string): Promise<PublicCategory[]> {
    const rows = await new StudentCategoriesRepository(db).listActive(organizationId);
    return rows.map((row) => ({ id: row.id, name: row.name, appliesTo: describeCategory(row) }));
  }
}

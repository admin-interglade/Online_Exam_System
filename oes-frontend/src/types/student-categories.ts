/**
 * Student category management and exam age eligibility (Portal Admin). Contract and open
 * questions: docs/api-contracts/student-categories.md.
 */

/**
 * An exam's publication status. This is NOT a category's active/inactive status: the two are
 * separate concepts and are never derived from each other.
 */
export type ExamPublicationStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';

/** The eligibility part of an exam's configuration, as returned by R20. */
export interface ExamEligibilityConfig {
  id: string;
  /** Exam title, when the backend includes it. */
  title: string | null;
  /** Null when the backend sent no status, or one this screen does not know. */
  publicationStatus: ExamPublicationStatus | null;
  /** Whole years; null when not configured. */
  minAge: number | null;
  maxAge: number | null;
  /**
   * The exam's category override of the daily practice-test limit, 0 to 1000; null when none is
   * stored. It applies to the whole category, not to this exam alone.
   */
  practiceDailyLimit: number | null;
  /** Whether that override is in force (otherwise the organization default applies). */
  practiceLimitEnabled: boolean;
}

/** The age fields of the R21 / R22 request bodies. */
export interface ExamAgeInput {
  minAge: number;
  maxAge: number;
}

/** The practice-limit fields of the R22 request body; only the ones that changed are sent. */
export interface PracticeLimitInput {
  practiceDailyLimit?: number;
  practiceLimitEnabled?: boolean;
}

/** What R22 may carry: ages, practice-limit fields, or both. */
export type ExamUpdateInput = Partial<ExamAgeInput> & PracticeLimitInput;

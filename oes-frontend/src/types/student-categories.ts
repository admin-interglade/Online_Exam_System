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
}

/** The only eligibility fields confirmed on the R21 / R22 request bodies. */
export interface ExamAgeInput {
  minAge: number;
  maxAge: number;
}

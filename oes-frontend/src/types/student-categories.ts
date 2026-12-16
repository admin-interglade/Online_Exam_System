/**
 * Student category management and exam age eligibility (Portal Admin). Contract and open
 * questions: docs/api-contracts/student-categories.md.
 */

/**
 * An exam's publication status. This is NOT a category's active/inactive status: the two are
 * separate concepts and are never derived from each other.
 */
export type ExamPublicationStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'CLOSED' | 'ARCHIVED';

/** Every publication status the backend uses (oes-backend `EXAM_STATUSES`). */
export const EXAM_PUBLICATION_STATUSES: readonly ExamPublicationStatus[] = [
  'DRAFT',
  'SCHEDULED',
  'PUBLISHED',
  'CLOSED',
  'ARCHIVED',
];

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
  /** The exam's category and level, needed to find the template versions it may follow. */
  categoryId: string | null;
  examLevelId: string | null;
  /** The exam template version this exam follows; null when it follows none. */
  templateVersion: ExamTemplateLink | null;
  /** Whether phones may take the exam; false only when the backend says so. */
  mobileExamAllowed: boolean;
}

/** The template version an exam follows (R20 `templateVersion`). */
export interface ExamTemplateLink {
  versionId: string;
  templateId: string;
  version: number;
  name: string;
  templateType: 'PRACTICE' | 'ACTUAL';
  /** A version's own lifecycle status, never the exam's. */
  status: string;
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

/**
 * R21 request (`CreateExam`, a strict schema). A new exam is always created as DRAFT. The ages
 * are optional but go together, and must lie within the category's own range.
 */
export interface CreateExamInput {
  /** Letters, digits, "-" and "_", up to 50; upper-cased by the backend. */
  code: string;
  /** Up to 200 characters. */
  title: string;
  /** Up to 2000 characters. */
  description?: string | null;
  categoryId: string;
  examLevelId: string;
  minAge?: number | null;
  maxAge?: number | null;
  /** Default true when omitted. */
  mobileExamAllowed?: boolean;
  /** 1 to 1440. */
  durationMinutes: number;
  /** Above 0, at most two decimals. */
  totalMarks: number;
  passMarks?: number | null;
}

/** What R22 may carry: ages, practice-limit fields, or both. */
export type ExamUpdateInput = Partial<ExamAgeInput> &
  PracticeLimitInput & {
    /** A published version of the exam's category and level, or `null` to clear. DRAFT exams only. */
    templateVersionId?: string | null;
    /** Whether phones may take the exam (tablets are never restricted). */
    mobileExamAllowed?: boolean;
  };

/* ---------- Category management (`/admin/student-categories`) ---------- */

/** A category's own status. Never derived from an exam's publication status. */
export type CategoryStatus = 'ACTIVE' | 'INACTIVE';

export interface StudentCategory {
  id: string;
  code: string;
  name: string;
  minAge: number;
  maxAge: number;
  minGrade: number;
  maxGrade: number;
  /** Every grade from `minGrade` to `maxGrade`. */
  grades: number[];
  /** "YYYY-MM-DD" or null. */
  ageCutoffDate: string | null;
  /** Lower wins when a student matches several categories. */
  priority: number;
  status: CategoryStatus;
  active: boolean;
  availableForNewExams: boolean;
  examCount: number;
  studentCount: number;
  createdAt: string;
  /** Sent back as `expectedUpdatedAt` so someone else's change is never overwritten. */
  updatedAt: string;
}

export interface CategoryExam {
  id: string;
  title: string;
  /** The exam's publication status, as the backend wrote it. */
  status: string;
}

export interface StudentCategoryDetail extends StudentCategory {
  exams: CategoryExam[];
}

export interface CategoryListQuery {
  page: number;
  pageSize: number;
  /** Part of the name or code. */
  q?: string;
  status?: CategoryStatus;
  age?: number;
  grade?: number;
}

export interface CategoryListPage {
  items: StudentCategory[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

/** The editable fields, as the create and update requests name them. */
export interface CategoryFieldsInput {
  name: string;
  minAge: number;
  maxAge: number;
  /** Consecutive grades. */
  grades: number[];
  ageCutoffDate: string | null;
  priority: number;
}

export interface CreateCategoryInput extends CategoryFieldsInput {
  /** Generated from the name when omitted. */
  code?: string;
  active: boolean;
}

/** Only the fields that changed, plus the `updatedAt` the admin started from. */
export type UpdateCategoryInput = Partial<CategoryFieldsInput> & { expectedUpdatedAt: string };

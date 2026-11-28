/** Registration fee as shown to visitors. Sourced from the configuration service (OES-26). */
export interface RegistrationFee {
  /** Amount in major units (e.g. 499 for ₹499.00). Always a finite, non-negative number. */
  amount: number;
  /** ISO 4217 currency code, e.g. "INR". */
  currency: string;
}

/** A public exam category (age/grade group). Rules themselves stay on the backend (OES-39). */
export interface ExamCategory {
  id: string;
  name: string;
  /** Who the category applies to, as published by the backend, e.g. "Grades 3–4". */
  appliesTo: string;
}

/* ---------- Exam calendar (public schedules) ---------- */

/**
 * Public lifecycle of a published exam, decided by the backend from its configured dates and
 * business rules. Draft or unpublished schedules never reach the public site.
 */
export type ExamPublicStatus =
  'upcoming' | 'registration-open' | 'registration-closed' | 'completed';

/** A named reference published with a schedule (exam level or category). */
export interface PublicReference {
  id: string;
  name: string;
}

/** One published examination as shown on the public calendar. */
export interface PublicExamSchedule {
  id: string;
  name: string;
  level: PublicReference;
  /** Categories the exam is open to; empty when it is open to every category. */
  categories: PublicReference[];
  /** ISO 8601 instants (with offset) bounding the examination window. */
  examStartsAt: string;
  examEndsAt: string;
  /** ISO 8601 instant registration opens, or null when not configured. */
  registrationOpensAt: string | null;
  /** ISO 8601 instant of the registration deadline. */
  registrationClosesAt: string;
  /** IANA time zone the schedule is published in, e.g. "Asia/Kolkata". */
  timeZone: string;
  status: ExamPublicStatus;
  /** True only when the backend's registration workflow currently accepts sign-ups. */
  canRegister: boolean;
}

/* ---------- Eligibility checker ---------- */

/** Options the eligibility form needs, all published by the backend. */
export interface EligibilityFormOptions {
  /** Grades the program supports, in display order. */
  grades: PublicReference[];
  /** When true, eligibility depends on the exam and the visitor must choose one. */
  examSpecific: boolean;
  /** Exams the visitor can check against (only used when `examSpecific`). */
  exams: PublicReference[];
}

export interface EligibilityCheckRequest {
  /** ISO "YYYY-MM-DD". */
  dateOfBirth: string;
  gradeId: string;
  examId: string | null;
}

/**
 * `eligible`: a category matched. `not-eligible`: rules exist but the visitor does not meet
 * them. `no-category`: no eligibility rule is configured for these details.
 */
export type EligibilityOutcome = 'eligible' | 'not-eligible' | 'no-category';

/** The backend's eligibility decision. The frontend only displays it, never derives it. */
export interface EligibilityResult {
  outcome: EligibilityOutcome;
  /** Present only when `outcome` is `eligible`. */
  category: (PublicReference & { description: string | null }) | null;
  explanation: string;
  nextSteps: string[];
  /** True when the visitor can register right now for the checked exam. */
  canRegister: boolean;
}

/* ---------- Contact / enquiry form (OES-32) ---------- */

export type EnquiryType = 'STUDENT' | 'SCHOOL';

/** A validated, trimmed enquiry ready to send. */
export interface EnquiryRequest {
  name: string;
  email: string;
  phone: string;
  /** `null` when the visitor left the optional school name blank. */
  school: string | null;
  enquiryType: EnquiryType;
  message: string;
  /** Token from the CAPTCHA widget. The backend verifies it; the browser never does. */
  captchaToken: string;
}

/** The backend's confirmation that an enquiry was saved. */
export interface EnquiryReceipt {
  /** Reference number to quote in follow-ups, e.g. "ENQ-20261029-0001". */
  referenceNo: string | null;
}

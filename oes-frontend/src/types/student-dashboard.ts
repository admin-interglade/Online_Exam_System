/**
 * Student Dashboard Overview (R18 — `GET /student/dashboard`). CONFIRMED by the backend (oes-backend docs/student-portal-api.md): see docs/api-contracts/student-dashboard.md.
 * Status values reuse the backend's existing enums where a table already exists (users.status,
 * payments.status, results.outcome/status, study_materials.material_type).
 *
 * Every section is optional: the backend returns null (or an empty list) when the information is
 * not available, and the page shows an empty state instead of failing.
 */

/** `users.status` (OES-33/35). */
export type RegistrationStatus = 'PENDING_PAYMENT' | 'ACTIVE' | 'SUSPENDED' | 'DISABLED';

/** The registration fee's state as the backend decides it from `payments`. */
export type PaymentStatus =
  'NOT_APPLICABLE' | 'SPONSORED' | 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED' | 'REFUNDED';

/** Integer minor units + ISO 4217 currency (oes-backend docs/api-conventions.md). */
export interface Money {
  amountMinor: number;
  currency: string;
}

export interface DashboardPayment {
  status: PaymentStatus;
  /** What is due when payment is pending; null when nothing is due. */
  amountDue: Money | null;
  /** True only when the backend says the student may start a payment now. */
  canPay: boolean;
}

export type QualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING';

export interface DashboardLevel {
  /** `exam_levels` row; null before a level is assigned. */
  current: { id: string; name: string } | null;
  /** Null when no qualification decision or pending result exists. */
  qualification: { status: QualificationStatus; updatedAt: string | null } | null;
}

/** Decided by the backend from the exam window (`exams.starts_at` / `ends_at`). */
export type ExamWindowStatus = 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export interface DashboardUpcomingExam {
  id: string;
  title: string;
  levelName: string | null;
  /** ISO 8601 instants of the exam window. */
  startsAt: string;
  endsAt: string;
  durationMinutes: number | null;
  /** IANA zone the schedule is published in, e.g. "Asia/Kolkata"; null = viewer's zone. */
  timeZone: string | null;
  windowStatus: ExamWindowStatus;
  /** Seconds from the server's "now" (countdowns stay right on a wrong device clock). */
  startsInSeconds: number | null;
  endsInSeconds: number | null;
  /** True only when the window is open AND the student is eligible (backend decides). */
  canStart: boolean;
  /**
   * The student's own registration for this exam (`exam_registrations.status`); null = not
   * enrolled. Undefined only when an older backend does not send it.
   */
  registrationStatus?: ExamRegistrationStatus | null;
}

/** `exam_registrations.status`. */
export type ExamRegistrationStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';

export interface DashboardPractice {
  usedToday: number;
  /** The configured daily limit (never hard-coded in the frontend). */
  dailyLimit: number;
  remainingToday: number;
}

export interface DashboardLatestResult {
  id: string;
  title: string;
  kind: 'EXAM' | 'PRACTICE';
  /** `results.percentage`; null when withheld or not scored yet. */
  percentage: number | null;
  /** `results.outcome`. */
  outcome: 'PASS' | 'FAIL' | 'DISQUALIFIED' | null;
  /** `results.status` (only PROVISIONAL or PUBLISHED results are returned). */
  status: 'PROVISIONAL' | 'PUBLISHED';
  completedAt: string | null;
}

export interface DashboardLeaderboard {
  rank: number;
  totalParticipants: number | null;
  /** Human-readable scope the backend ranked within, e.g. "Junior category, Level 2". */
  scopeLabel: string | null;
}

/** `study_materials.material_type`. */
export type StudyMaterialType = 'PDF' | 'DOCUMENT' | 'VIDEO' | 'IMAGE' | 'LINK';

export interface DashboardStudyMaterial {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  materialType: StudyMaterialType | null;
  /** Where to open it (https URL or app path); null when it cannot be opened from here. */
  url: string | null;
}

export interface DashboardNotification {
  id: string;
  kind: 'NOTIFICATION' | 'ANNOUNCEMENT';
  title: string;
  message: string | null;
  createdAt: string;
  /** Null when read tracking is not supported for this item (e.g. announcements). */
  read: boolean | null;
}

export interface StudentDashboard {
  registration: { status: RegistrationStatus } | null;
  payment: DashboardPayment | null;
  level: DashboardLevel | null;
  upcomingExam: DashboardUpcomingExam | null;
  practice: DashboardPractice | null;
  latestResult: DashboardLatestResult | null;
  leaderboard: DashboardLeaderboard | null;
  studyMaterials: DashboardStudyMaterial[];
  notifications: DashboardNotification[];
}

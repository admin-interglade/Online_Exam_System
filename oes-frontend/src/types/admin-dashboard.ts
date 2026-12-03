/**
 * Portal Admin dashboard models (oes-backend `admin-dashboard` module). Status values are
 * whatever the backend returns; the UI never hardcodes the full list.
 */

/** Calendar days (`YYYY-MM-DD`, organization time zone), both inclusive. */
export interface ReportingPeriod {
  from: string;
  to: string;
}

export type DashboardWidgetId =
  | 'students'
  | 'registrations'
  | 'payments'
  | 'exams'
  | 'proctoring'
  | 'bulkUploads'
  | 'systemAlerts';

export interface WidgetAvailability {
  available: boolean;
  /** `NOT_IMPLEMENTED` today; other reasons may be added by the backend. */
  reason: string | null;
  supportsDateRange: boolean;
}

export interface DashboardOverview {
  generatedAt: string;
  timeZone: string;
  today: ReportingPeriod;
  currentWeek: ReportingPeriod;
  maxRangeDays: number;
  /** Widgets the backend did not mention are treated as unavailable. */
  widgets: Partial<Record<DashboardWidgetId, WidgetAvailability>>;
}

export interface StatusCount {
  status: string;
  count: number;
}

export interface StudentsSummary {
  generatedAt: string;
  schools: { total: number; active: number };
  students: {
    total: number;
    pendingCategoryReview: number;
    atUnlistedSchool: number;
    byAccountStatus: StatusCount[];
  };
  byCategory: {
    categoryId: string;
    code: string;
    name: string;
    isActive: boolean;
    count: number;
  }[];
  bySchool: {
    items: {
      schoolId: string;
      name: string;
      city: string | null;
      isActive: boolean;
      count: number;
    }[];
    remainingSchools: number;
    remainingStudents: number;
  };
}

export interface PeriodCounts {
  today: number;
  currentWeek: number;
  inRange: number;
}

export interface RegistrationsSummary {
  generatedAt: string;
  timeZone: string;
  today: ReportingPeriod;
  currentWeek: ReportingPeriod;
  range: ReportingPeriod;
  studentRegistrations: PeriodCounts;
  examRegistrations: PeriodCounts & { inRangeByStatus: StatusCount[] };
  daily: { date: string; studentRegistrations: number; examRegistrations: number }[];
}

export type PaymentGroup = 'PAID' | 'PENDING' | 'UNSUCCESSFUL' | 'REFUNDED';

export interface MoneyAmount {
  currency: string;
  /** Decimal string, e.g. "1000.50". */
  amount: string;
}

export interface PaymentsSummary {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  total: number;
  byStatus: { status: string; group: PaymentGroup; count: number; amounts: MoneyAmount[] }[];
  byGroup: { group: PaymentGroup; statuses: string[]; count: number; amounts: MoneyAmount[] }[];
}

export interface DashboardExam {
  id: string;
  code: string;
  title: string;
  status: string;
  startsAt: string;
  endsAt: string | null;
  durationMinutes: number;
  categoryName: string;
  levelName: string;
  confirmedRegistrations: number;
  attempts: {
    total: number;
    inProgress: number;
    submitted: number;
    abandoned: number;
    disqualified: number;
  };
}

export interface ExamsSummary {
  generatedAt: string;
  live: { total: number; items: DashboardExam[] };
  upcoming: { total: number; items: DashboardExam[] };
}

export interface ProctoringSummary {
  generatedAt: string;
  pendingReview: number;
  attemptsAffected: number;
  examsAffected: number;
  oldestPendingAt: string | null;
}

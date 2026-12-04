/**
 * School Admin dashboard models (oes-backend `school-admin-dashboard` module). Every figure is
 * about the signed-in School Admin's own school, which the backend takes from the session.
 * Status values are whatever the backend returns; the UI never hardcodes the full list.
 */
import { type MoneyAmount, type PaymentGroup, type ReportingPeriod } from './admin-dashboard';

export type SchoolWidgetId =
  'students' | 'payments' | 'exams' | 'performance' | 'topPerformers' | 'ranking' | 'bulkUploads';

/** Dashboard filters; `period` stands for the `from`/`to` pair. */
export type SchoolDashboardFilterId = 'period' | 'grade' | 'categoryId' | 'examLevelId' | 'examId';

export interface SchoolWidgetAvailability {
  available: boolean;
  /** `NOT_IMPLEMENTED` today; other reasons may be added by the backend. */
  reason: string | null;
  /** Filters this widget's endpoint accepts. Others are not sent to it. */
  filters: SchoolDashboardFilterId[];
}

export interface FilterOption {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ExamOption {
  id: string;
  code: string;
  title: string;
  examLevelId: string;
  categoryId: string;
  startsAt: string | null;
}

export interface SchoolDashboardOverview {
  generatedAt: string;
  school: { id: string; code: string | null; name: string; city: string | null };
  timeZone: string;
  today: string;
  defaultPeriod: ReportingPeriod;
  maxRangeDays: number;
  /** Widgets the backend did not mention are treated as unavailable. */
  widgets: Partial<Record<SchoolWidgetId, SchoolWidgetAvailability>>;
  filterOptions: {
    grades: number[];
    categories: FilterOption[];
    examLevels: (FilterOption & { sequence: number })[];
    exams: ExamOption[];
  };
}

/** The filter values applied to the dashboard (from the URL). `null` = not filtered. */
export interface SchoolDashboardFilters {
  /** `null` = the backend's default period (`overview.defaultPeriod`). */
  range: ReportingPeriod | null;
  grade: number | null;
  categoryId: string | null;
  examLevelId: string | null;
  examId: string | null;
}

export interface SchoolStudentsSummary {
  generatedAt: string;
  total: number;
  byAccountStatus: { status: string; count: number }[];
  byGrade: { grade: number; count: number }[];
  byCategory: {
    categoryId: string;
    code: string;
    name: string;
    isActive: boolean;
    count: number;
  }[];
  pendingCategoryReview: number;
}

export interface SchoolPaymentsSummary {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  total: number;
  byStatus: { status: string; group: PaymentGroup; count: number; amounts: MoneyAmount[] }[];
  byGroup: { group: PaymentGroup; statuses: string[]; count: number; amounts: MoneyAmount[] }[];
}

export type ExamPhase = 'UPCOMING' | 'LIVE' | 'COMPLETED';

export interface SchoolDashboardExam {
  examId: string;
  code: string;
  title: string;
  status: string;
  phase: ExamPhase;
  startsAt: string;
  endsAt: string | null;
  examLevelId: string;
  levelName: string;
  categoryId: string;
  categoryName: string;
  /** The school's confirmed registrations. */
  expectedParticipants: number;
  pendingPayment: number;
  /** Active students of the school in the exam's category. */
  eligibleStudents: number;
}

export interface SchoolExamsSummary {
  generatedAt: string;
  upcoming: { total: number; items: SchoolDashboardExam[] };
  completed: { total: number; items: SchoolDashboardExam[] };
}

export interface PerformanceCounts {
  registered: number;
  attended: number;
  /** Percentage with one decimal; `null` when nobody was registered. */
  attendanceRate: number | null;
  resultsPublished: number;
  passed: number;
  /** Percentage with one decimal; `null` when no result is published. */
  passRate: number | null;
}

export interface SchoolPerformanceSummary {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  totals: PerformanceCounts & { exams: number };
  byExam: (PerformanceCounts & {
    examId: string;
    code: string;
    title: string;
    startsAt: string;
    examLevelId: string;
    levelName: string;
    categoryName: string;
  })[];
  byLevel: (PerformanceCounts & {
    examLevelId: string;
    levelName: string;
    sequence: number;
    exams: number;
  })[];
}

export interface TopPerformer {
  schoolRank: number;
  studentId: string;
  studentName: string;
  grade: number;
  categoryName: string | null;
  examId: string;
  examTitle: string;
  levelName: string;
  percentage: number;
  marksObtained: number;
  totalMarks: number;
  outcome: string;
  /** Organization-wide rank in that exam, when results were published with one. */
  examRank: number | null;
}

export interface SchoolTopPerformers {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  totalStudents: number;
  items: TopPerformer[];
}

export type RankingStatus = 'RANKED' | 'NO_RESULTS' | 'TOO_FEW_RESULTS';

export interface SchoolRanking {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  criteria: { metric: string; description: string; minimumResults: number; tieRule: string };
  school: {
    status: RankingStatus;
    rank: number | null;
    averagePercentage: number | null;
    results: number;
    passRate: number | null;
  };
  rankedSchools: number;
  participatingSchools: number;
  organizationAveragePercentage: number | null;
}

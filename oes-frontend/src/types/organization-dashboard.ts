/**
 * Organization Admin dashboard models (oes-backend `organization-dashboard` module, ADR 0015).
 * Every figure covers the signed-in admin's organization, which the backend takes from the
 * session. Rates are percentages with one decimal, or `null` when there is nothing to divide by.
 */
import { type MoneyAmount, type PaymentGroup, type ReportingPeriod } from './admin-dashboard';

export type OrgWidgetId =
  'summary' | 'registrations' | 'examPerformance' | 'topSchools' | 'proctoring';

/** Dashboard filters; `period` stands for the `from`/`to` pair. */
export type OrgDashboardFilterId = 'period' | 'schoolId' | 'categoryId' | 'examLevelId' | 'examId';

export interface Availability {
  available: boolean;
  reason: string | null;
}

export interface OrgWidgetAvailability extends Availability {
  /** Filters this widget's endpoint accepts. Others are never sent to it. */
  filters: OrgDashboardFilterId[];
}

export interface OrgDashboardOverview {
  generatedAt: string;
  organization: { id: string; code: string; name: string };
  timeZone: string;
  today: string;
  defaultPeriod: ReportingPeriod;
  maxRangeDays: number;
  widgets: Partial<Record<OrgWidgetId, OrgWidgetAvailability>>;
  /** Filters the data cannot support yet (no exam cycles exist). */
  filters: { examCycle: Availability };
  filterOptions: {
    schools: { id: string; code: string | null; name: string; isActive: boolean }[];
    categories: { id: string; name: string; isActive: boolean }[];
    examLevels: { id: string; name: string; sequence: number; isActive: boolean }[];
    exams: {
      id: string;
      code: string;
      title: string;
      examLevelId: string;
      categoryId: string;
      startsAt: string | null;
    }[];
  };
}

/** The filter values applied to the dashboard (from the URL). `null` = not filtered. */
export interface OrgDashboardFilters {
  /** `null` = the backend's default period (`overview.defaultPeriod`). */
  range: ReportingPeriod | null;
  schoolId: string | null;
  categoryId: string | null;
  examLevelId: string | null;
  examId: string | null;
}

export interface StudentStatusCounts {
  total: number;
  active: number;
  pendingPayment: number;
  inactive: number;
}

export interface OrgSummary {
  generatedAt: string;
  schools: { total: number; active: number; inactive: number };
  students: StudentStatusCounts & {
    byStatus: { status: string; count: number }[];
    atUnlistedSchool: number;
  };
  bySchool: (StudentStatusCounts & {
    schoolId: string;
    code: string | null;
    name: string;
    isActive: boolean;
  })[];
}

export type FunnelStageId = 'REGISTERED' | 'PAID' | 'APPEARED' | 'QUALIFIED';

export interface Conversion {
  denominatorStage: FunnelStageId;
  denominator: number;
  rate: number | null;
}

export interface FunnelStage {
  stage: FunnelStageId;
  count: number;
  fromPrevious: Conversion | null;
  fromRegistered: Conversion | null;
}

export interface OrgRegistrations {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  funnel: FunnelStage[];
  trend: {
    granularity: 'DAY' | 'WEEK';
    points: { periodStart: string; registered: number; paid: number }[];
  };
}

export interface Participation {
  registered: number;
  appeared: number;
  absent: number;
  resultsPublished: number;
  resultsPending: number;
  passed: number;
  failed: number;
  participationRate: number | null;
  passRate: number | null;
}

export interface ExamParticipation extends Participation {
  examId: string;
  code: string;
  title: string;
  startsAt: string;
  examLevelId: string;
  levelName: string;
  categoryName: string;
}

export interface OrgExamPerformance {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  totals: Participation & { exams: number };
  byLevel: (Participation & {
    examLevelId: string;
    levelName: string;
    sequence: number;
    exams: number;
  })[];
  byExam: ExamParticipation[];
  bySchool: (Participation & { schoolId: string; code: string | null; name: string })[];
}

export type RankingMetric = 'performance' | 'participation';

export interface OrgTopSchools {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  criteria: {
    metric: RankingMetric;
    description: string;
    minimum: { field: 'results' | 'registered'; value: number };
    tieRule: string;
    displayOrder: string;
  };
  rankedSchools: number;
  participatingSchools: number;
  organizationAveragePercentage: number | null;
  items: {
    rank: number;
    schoolId: string;
    code: string | null;
    name: string;
    totalStudents: number;
    registered: number;
    appeared: number;
    participationRate: number | null;
    results: number;
    averagePercentage: number | null;
    passRate: number | null;
  }[];
}

export interface ProctoringCounts {
  incidents: number;
  bySeverity: { severity: string; count: number }[];
  attemptsWithIncidents: number;
  reviews: {
    total: number;
    byStatus: { status: string; count: number }[];
    pending: number;
    reviewed: number;
  };
}

export interface OrgProctoring {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  totals: ProctoringCounts;
  byEventType: { eventType: string; incidents: number }[];
  bySchool: {
    schoolId: string;
    code: string | null;
    name: string;
    incidents: number;
    critical: number;
    attemptsWithIncidents: number;
    pendingReviews: number;
  }[];
}

export interface OrgSchoolDashboard {
  generatedAt: string;
  timeZone: string;
  range: ReportingPeriod;
  school: { id: string; code: string | null; name: string; city: string | null; isActive: boolean };
  students: StudentStatusCounts;
  registrations: { funnel: FunnelStage[] };
  payments: {
    total: number;
    byStatus: { status: string; group: PaymentGroup; count: number; amounts: MoneyAmount[] }[];
    byGroup: { group: PaymentGroup; statuses: string[]; count: number; amounts: MoneyAmount[] }[];
  };
  performance: {
    totals: Participation & { exams: number };
    averagePercentage: number | null;
    byExam: ExamParticipation[];
  };
  proctoring: ProctoringCounts;
}

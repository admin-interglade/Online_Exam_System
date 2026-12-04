/**
 * School Performance Comparison (oes-backend `school-performance` module, ADR 0019; contract in
 * oes-backend/docs/school-performance-api.md). The organization is always the signed-in
 * Organization Admin's, decided by the backend from the session: no type here carries an
 * organization id. Rates and scores are percentages; `null` means "no data", never 0.
 */

export const METRICS = ['AVERAGE_SCORE', 'PASS_RATE', 'QUALIFIERS', 'PARTICIPATION'] as const;
export type Metric = (typeof METRICS)[number];

export const RANK_STATUSES = ['RANKED', 'INSUFFICIENT_DATA', 'NO_DATA', 'NOT_RANKED'] as const;
export type RankStatus = (typeof RANK_STATUSES)[number];

export const EXPORT_TYPES = ['RANKING', 'COMPARISON', 'HEATMAP'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'CSV'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const DELIVERY_STATUSES = ['SENT', 'FAILED'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface ReportingPeriod {
  from: string;
  to: string;
}

export interface SchoolRef {
  id: string;
  code: string | null;
  name: string;
  isActive: boolean;
}

export interface LevelRef {
  id: string;
  name: string;
  sequence: number;
}

export interface MetricInfo {
  metric: Metric;
  label: string;
  definition: string;
}

export interface PerformanceOptions {
  timeZone: string;
  today: string;
  defaultPeriod: ReportingPeriod;
  maxRangeDays: number;
  metrics: (MetricInfo & { minimumSample: number })[];
  schools: SchoolRef[];
  categories: { id: string; name: string; isActive: boolean }[];
  examLevels: (LevelRef & { isActive: boolean })[];
  exams: {
    id: string;
    code: string;
    title: string;
    examLevelId: string;
    categoryId: string;
    startsAt: string | null;
  }[];
  compare: { min: number; max: number };
  /** Exams are not grouped into cycles yet: always unavailable. */
  examCycleAvailable: boolean;
}

/** Filters shared by every view (all optional; the period defaults to the last 365 days). */
export interface PerformanceFilters {
  from: string | null;
  to: string | null;
  categoryId: string | null;
  examLevelId: string | null;
  examId: string | null;
}

export interface AppliedFilters {
  period: ReportingPeriod;
  categoryId: string | null;
  examLevelId: string | null;
  examId: string | null;
}

export interface Figures {
  registered: number;
  appeared: number;
  absent: number;
  participationRate: number | null;
  results: number;
  passed: number;
  failed: number;
  passRate: number | null;
  averageScore: number | null;
  qualifiers: number;
}

export interface RankingItem {
  rank: number | null;
  status: RankStatus;
  school: SchoolRef;
  value: number | null;
  sampleSize: number;
  minimumSample: number;
  figures: Figures;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface Rankings {
  generatedAt: string;
  metric: MetricInfo;
  filters: AppliedFilters;
  rankedSchools: number;
  participatingSchools: number;
  items: RankingItem[];
  page: PageMeta;
}

export interface HeatCell {
  section: string;
  /** Average section percentage; `null` = no results (not the same as 0). */
  average: number | null;
  students: number;
}

export interface SectionLine {
  whole: { average: number | null; students: number };
  cells: HeatCell[];
}

export interface SectionPerformance {
  generatedAt: string;
  exam: {
    id: string;
    code: string;
    title: string;
    startsAt: string | null;
    level: { id: string; name: string };
    category: { id: string; name: string };
  };
  sections: string[];
  organization: SectionLine;
  schools: (SectionLine & { school: SchoolRef })[];
}

export interface Rank {
  rank: number | null;
  status: RankStatus;
  value: number | null;
  sampleSize: number;
  minimumSample: number;
  rankedSchools: number;
}

export type Ranks = Record<Metric, Rank>;

export interface LevelQualifiers {
  level: LevelRef;
  nextLevel: LevelRef | null;
  studentsWithResults: number;
  qualifiers: number;
  qualificationRate: number | null;
}

export interface Comparison {
  generatedAt: string;
  filters: AppliedFilters;
  metrics: MetricInfo[];
  sections: string[] | null;
  sectionsUnavailable: boolean;
  schools: {
    school: SchoolRef;
    figures: Figures;
    ranks: Ranks;
    qualifiersByLevel: LevelQualifiers[];
    sections: SectionLine | null;
  }[];
}

export interface SchoolDetail {
  generatedAt: string;
  filters: AppliedFilters;
  school: SchoolRef;
  figures: Figures;
  ranks: Ranks;
  qualifiersByLevel: LevelQualifiers[];
  organization: {
    averageScore: number | null;
    passRate: number | null;
    participationRate: number | null;
  };
  exams: {
    exam: { id: string; code: string; title: string; level: string };
    startsAt: string;
    registered: number;
    appeared: number;
    participationRate: number | null;
    results: number;
    passed: number;
    passRate: number | null;
    averageScore: number | null;
  }[];
  sections: {
    exam: { id: string; title: string };
    names: string[];
    school: SectionLine;
    organization: SectionLine;
  } | null;
}

export interface PerformanceExport {
  id: string;
  reportType: ExportType;
  format: ExportFormat;
  status: ExportStatus;
  rowCount: number | null;
  fileName: string | null;
  sizeBytes: number | null;
  requestedAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  error: { code: string; message: string } | null;
  downloadAvailable: boolean;
}

export type CreateExportRequest =
  | {
      reportType: 'RANKING';
      format: ExportFormat;
      filters: Record<string, string> & { metric: Metric };
    }
  | {
      reportType: 'COMPARISON';
      format: ExportFormat;
      filters: Record<string, string | string[]> & { schoolIds: string[] };
    }
  | {
      reportType: 'HEATMAP';
      format: ExportFormat;
      filters: { examId: string; categoryId?: string; schoolIds?: string[] };
    };

export interface Recipient {
  id: string;
  name: string | null;
  email: string;
}

export interface ShareRecipients {
  school: SchoolRef;
  recipients: Recipient[];
}

export interface ShareSummary {
  id: string;
  school: { id: string; name: string };
  sharedAt: string;
  sharedBy: { id: string | null; name: string | null };
  message: string | null;
  recipients: (Recipient & {
    deliveryStatus: DeliveryStatus;
    deliveredAt: string | null;
    viewedAt: string | null;
  })[];
}

export interface Share extends ShareSummary {
  report: SchoolDetail;
}

export interface CreateShareRequest {
  schoolId: string;
  /** Generated once per dialog: a repeated submission returns the first share. */
  requestId: string;
  filters: Record<string, string>;
  message?: string;
}

export interface SharedReportSummary {
  id: string;
  sharedAt: string;
  sharedBy: string | null;
  message: string | null;
}

export interface SharedReport extends SharedReportSummary {
  report: SchoolDetail;
}

export interface SharedReportPage {
  items: SharedReportSummary[];
  page: PageMeta;
}

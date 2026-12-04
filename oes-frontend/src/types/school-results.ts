/**
 * School Results and Reports (oes-backend `school-results` module, ADR 0014;
 * contract in oes-backend/docs/school-results-api.md). Everything is about the signed-in School
 * Admin's school, decided by the backend from the session: no type here carries a school id
 * the frontend could choose.
 */

export const RESULT_STATUSES = ['PASS', 'FAIL', 'DISQUALIFIED', 'PENDING'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const QUALIFICATION_STATUSES = ['QUALIFIED', 'NOT_QUALIFIED', 'PENDING'] as const;
export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[number];

export const REPORT_TYPES = ['RESULTS', 'SECTION_PERFORMANCE', 'QUALIFIED_STUDENTS'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['XLSX', 'PDF'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const RESULT_SORT_FIELDS = ['examDate', 'studentName', 'grade', 'score'] as const;
export type ResultSortField = (typeof RESULT_SORT_FIELDS)[number];

export interface ExamLevel {
  id: string;
  code: string;
  name: string;
  sequence: number;
}

export interface ExamOption {
  id: string;
  code: string;
  title: string;
  examLevelId: string;
  examDate: string | null;
}

export interface SchoolResultsOptions {
  school: { id: string; code: string | null; name: string };
  timeZone: string;
  today: string;
  grades: number[];
  examLevels: ExamLevel[];
  exams: ExamOption[];
  exportLimits: { maxRows: Record<ExportFormat, number>; retentionHours: number };
  minimumComparisonResults: number;
}

export interface ResultScore {
  marksObtained: number;
  totalMarks: number;
  percentage: number;
}

export interface SchoolResultRow {
  studentId: string;
  studentName: string;
  grade: number;
  exam: { id: string; code: string; title: string };
  examLevel: ExamLevel;
  examDate: string | null;
  /** `null` while the result is not published. */
  score: ResultScore | null;
  resultStatus: ResultStatus;
  qualificationStatus: QualificationStatus;
  nextEligibleLevel: ExamLevel | null;
  publishedAt: string | null;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface SchoolResultsPage {
  items: SchoolResultRow[];
  page: PageMeta;
}

export interface Comparison {
  schoolAverage: number | null;
  overallAverage: number | null;
  difference: number | null;
  schoolStudents: number;
  overallStudents: number;
  comparison: 'AVAILABLE' | 'TOO_FEW_RESULTS';
}

export interface SectionPerformance {
  exam: { id: string; code: string; title: string; examDate: string | null; level: ExamLevel };
  grade: number | null;
  totals: Comparison;
  sections: (Comparison & { sectionName: string })[];
  minimumComparisonResults: number;
}

export interface ReportExport {
  id: string;
  reportType: ReportType;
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

/** Filters shared by every section, as held in the URL. */
export interface SchoolResultsFilters {
  examId: string | null;
  examLevelId: string | null;
  grade: number | null;
  from: string | null;
  to: string | null;
  resultStatus: ResultStatus | null;
  qualificationStatus: QualificationStatus | null;
}

export interface SortSpec {
  field: ResultSortField;
  direction: 'asc' | 'desc';
}

export interface CreateExportRequest {
  reportType: ReportType;
  format: ExportFormat;
  filters: Record<string, string | number>;
  sort?: string;
}

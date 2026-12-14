/** Level 3 attendance, results, ranking and certificates (oes-backend docs/level3-results-api.md). */

export interface PageInfo {
  readonly page: number;
  readonly pageSize: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

export const REASON_MIN = 3;
export const REASON_MAX = 500;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

// ---- Attendance ---------------------------------------------------------------------------

export const ATTENDANCE_STATUSES = ['PENDING', 'PRESENT', 'ABSENT', 'CANCELLED'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_METHODS = ['QR_SCAN', 'MANUAL'] as const;
export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];

export interface AttendanceSummary {
  readonly totalAllocated: number;
  readonly present: number;
  readonly absent: number;
  readonly pending: number;
  readonly attendancePercentage: number;
  readonly finalized: boolean;
}

export interface AttendanceRow {
  readonly allocationId: string;
  readonly studentId: string;
  readonly rollNumber: string;
  readonly studentName: string;
  readonly applicationNumber: string | null;
  readonly schoolName: string | null;
  readonly venueName: string | null;
  readonly examDate: string | null;
  readonly slotId: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly attendanceStatus: AttendanceStatus;
  readonly checkInTime: string | null;
  readonly method: AttendanceMethod | null;
  readonly finalized: boolean;
}

export interface AttendancePage {
  readonly items: readonly AttendanceRow[];
  readonly page: PageInfo;
}

export interface AttendanceQuery {
  readonly examId: string;
  readonly venueId: string | null;
  readonly slotId: string | null;
  readonly search: string;
  readonly status: AttendanceStatus | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface ScanResult {
  readonly studentId: string;
  readonly studentName: string;
  readonly rollNumber: string;
  readonly schoolName: string | null;
  readonly attendanceStatus: AttendanceStatus;
  readonly checkInTime: string | null;
  readonly method: AttendanceMethod;
}

export interface ManualAttendanceInput {
  readonly allocationId: string;
  readonly status: 'PRESENT' | 'ABSENT';
  readonly reason: string;
}

export interface FinalizeAttendanceResult {
  readonly finalizedCount: number;
  readonly markedAbsent: number;
}

// ---- Result configuration -----------------------------------------------------------------

export const TIE_BREAKERS = ['NONE', 'LEVEL2_SCORE', 'LEVEL2_RANK'] as const;
export type TieBreaker = (typeof TIE_BREAKERS)[number];
export const ABSENT_POLICIES = ['EXCLUDE'] as const;
export const LEADERBOARD_VISIBILITIES = ['NONE', 'STUDENTS', 'PUBLIC'] as const;
export type LeaderboardVisibility = (typeof LEADERBOARD_VISIBILITIES)[number];
export const CERTIFICATE_RULES = ['QUALIFIED', 'WINNERS_ONLY', 'ALL_PARTICIPANTS'] as const;
export type CertificateRule = (typeof CERTIFICATE_RULES)[number];
export const PENDING_ATTENDANCE_POLICIES = ['MARK_ABSENT', 'BLOCK'] as const;
export type PendingAttendancePolicy = (typeof PENDING_ATTENDANCE_POLICIES)[number];

export interface ResultConfig {
  readonly examId: string;
  readonly maximumMarks: number;
  readonly qualifyingPercentage: number;
  readonly resultEntryOpensAt: string | null;
  readonly resultEntryClosesAt: string | null;
  readonly tieBreaker: TieBreaker;
  readonly winnerCount: number;
  readonly runnerUpCount: number;
  readonly leaderboardVisibility: LeaderboardVisibility;
  readonly allowPartialImport: boolean;
  readonly certificateTypes: CertificateRule;
  readonly pendingAttendancePolicy: PendingAttendancePolicy;
}

/** What the config form sends (the exam id travels in the body). */
export type ResultConfigInput = Omit<ResultConfig, 'examId'>;

// ---- Results ------------------------------------------------------------------------------

export const RESULT_STATUSES = ['PENDING', 'DRAFT', 'FINALIZED', 'PUBLISHED', 'ABSENT'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];
export const RANKING_STATUSES = ['NOT_CALCULATED', 'CALCULATED', 'STALE'] as const;
export type RankingStatus = (typeof RANKING_STATUSES)[number];

export interface ResultRow {
  readonly studentId: string;
  readonly rollNumber: string;
  readonly studentName: string;
  readonly schoolName: string | null;
  readonly attendanceStatus: AttendanceStatus;
  readonly maximumMarks: number;
  readonly score: number | null;
  readonly percentage: number | null;
  readonly resultStatus: ResultStatus;
  readonly resultId: string | null;
  readonly version: number | null;
  readonly remarks: string | null;
}

export interface ResultSummary {
  readonly eligible: number;
  readonly entered: number;
  readonly pending: number;
  readonly finalized: number;
  readonly published: number;
  readonly rankingStatus: RankingStatus;
}

export interface ResultPage {
  readonly items: readonly ResultRow[];
  readonly page: PageInfo;
  readonly summary: ResultSummary;
}

export interface ResultQuery {
  readonly examId: string;
  readonly venueId: string | null;
  readonly slotId: string | null;
  readonly search: string;
  readonly resultStatus: ResultStatus | null;
  readonly page: number;
  readonly pageSize: number;
}

export interface SaveResultInput {
  readonly studentId: string;
  readonly score: number;
  readonly remarks: string;
}

export interface SavedResult {
  readonly studentId: string;
  readonly score: number;
  readonly percentage: number;
  readonly resultStatus: ResultStatus;
}

export interface FinalizeResultsResult {
  readonly unchanged: boolean;
  readonly finalized: number;
}

// ---- Bulk import --------------------------------------------------------------------------

export const IMPORT_STATUSES = [
  'VALIDATION_COMPLETED',
  'VALIDATION_FAILED',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export interface ImportRowError {
  readonly row: number;
  readonly field: string;
  readonly value: string | null;
  readonly message: string;
}

export interface ResultImport {
  readonly importId: string;
  readonly status: ImportStatus;
  readonly totalRows: number;
  readonly validRows: number;
  readonly invalidRows: number;
  readonly errors: readonly ImportRowError[];
}

export interface ImportConfirmResult {
  readonly processed: number;
  readonly failed: number;
  readonly status: ImportStatus;
}

// ---- Rankings -----------------------------------------------------------------------------

export const FINAL_RESULTS = ['QUALIFIED', 'NOT_QUALIFIED', 'ABSENT'] as const;
export type FinalResult = (typeof FINAL_RESULTS)[number];
export const WINNER_TYPES = ['FIRST', 'SECOND', 'THIRD', 'RUNNER_UP'] as const;
export type WinnerType = (typeof WINNER_TYPES)[number];

export interface RankingRow {
  readonly rank: number | null;
  readonly categoryRank: number | null;
  readonly schoolRank: number | null;
  readonly studentId: string;
  readonly studentName: string;
  readonly rollNumber: string;
  readonly schoolName: string | null;
  readonly category: string | null;
  readonly score: number | null;
  readonly maximumMarks: number;
  readonly percentage: number | null;
  readonly result: FinalResult;
  readonly winnerType: WinnerType | null;
}

export interface RankingSummary {
  readonly ranked: number;
  readonly qualified: number;
  readonly rankingVersion: number | null;
  readonly calculatedAt: string | null;
  readonly status: RankingStatus;
}

export interface RankingPage {
  readonly items: readonly RankingRow[];
  readonly page: PageInfo;
  readonly summary: RankingSummary;
}

export interface RankingQuery {
  readonly examId: string;
  readonly search: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface PublishResultsResult {
  readonly unchanged: boolean;
  readonly published: number;
  readonly certificates: number;
}

// ---- Certificates -------------------------------------------------------------------------

export const CERTIFICATE_TYPES = ['WINNER', 'QUALIFIED', 'PARTICIPATION'] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];
export const CERTIFICATE_STATUSES = ['ISSUED', 'REVOKED'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export interface AdminCertificate {
  readonly id: string;
  readonly certificateNumber: string;
  readonly studentName: string;
  readonly rollNumber: string | null;
  readonly type: CertificateType;
  readonly status: CertificateStatus;
  readonly rank: number | null;
  readonly issueDate: string | null;
}

export interface CertificatePage {
  readonly items: readonly AdminCertificate[];
  readonly page: PageInfo;
}

export interface CertificateVerification {
  readonly valid: boolean;
  readonly status: string;
  readonly certificateNumber: string | null;
  readonly studentName: string | null;
  readonly examName: string | null;
  readonly level: string | null;
  readonly achievement: string | null;
  readonly rank: number | null;
  readonly issueDate: string | null;
}

// ---- Student ------------------------------------------------------------------------------

export type StudentLevel3Result =
  | { readonly published: false; readonly message: string }
  | {
      readonly published: true;
      readonly examId: string | null;
      readonly examName: string;
      readonly rollNumber: string;
      readonly score: number | null;
      readonly maximumMarks: number;
      readonly percentage: number | null;
      readonly rank: number | null;
      readonly categoryRank: number | null;
      readonly result: FinalResult;
      readonly winnerType: WinnerType | null;
      readonly certificateAvailable: boolean;
    };

export interface LeaderboardEntry {
  readonly rank: number;
  readonly studentName: string;
  readonly schoolName: string | null;
  readonly score: number | null;
  readonly category: string | null;
  readonly winnerType: WinnerType | null;
}

export interface LeaderboardPage {
  readonly items: readonly LeaderboardEntry[];
  readonly page: PageInfo;
}

import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type AdminCertificate,
  ATTENDANCE_METHODS,
  ATTENDANCE_STATUSES,
  type AttendancePage,
  type AttendanceRow,
  type AttendanceSummary,
  CERTIFICATE_RULES,
  CERTIFICATE_STATUSES,
  CERTIFICATE_TYPES,
  type CertificatePage,
  type CertificateVerification,
  FINAL_RESULTS,
  type FinalizeAttendanceResult,
  type FinalizeResultsResult,
  IMPORT_STATUSES,
  type ImportConfirmResult,
  type ImportRowError,
  LEADERBOARD_VISIBILITIES,
  type LeaderboardEntry,
  type LeaderboardPage,
  type PageInfo,
  PENDING_ATTENDANCE_POLICIES,
  type PublishResultsResult,
  RANKING_STATUSES,
  type RankingPage,
  type RankingRow,
  RESULT_STATUSES,
  type ResultConfig,
  type ResultImport,
  type ResultPage,
  type ResultRow,
  type SavedResult,
  type ScanResult,
  type StudentLevel3Result,
  TIE_BREAKERS,
  WINNER_TYPES,
  type WinnerType,
} from '@/types/level3-results';

/*
 * Strict readers for the Level 3 attendance/results responses (docs/level3-results-api.md). A
 * missing id, status or count is a broken response and becomes an ApiError. Lists carry their
 * pagination inside `data`, as the backend sends it.
 */

/** A finite number (scores and percentages may have decimals). */
function num(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ShapeError();
  return value;
}

function nullableNum(value: unknown): number | null {
  return value === null || value === undefined ? null : num(value);
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function optionalCount(value: unknown): number {
  return value === null || value === undefined ? 0 : count(value);
}

function optionalBool(value: unknown): boolean {
  return value === null || value === undefined ? false : bool(value);
}

/** A status from a newer backend must not break the list: unknown winner types are dropped. */
function winnerType(value: unknown): WinnerType | null {
  if (value === null || value === undefined) return null;
  return oneOf(value, WINNER_TYPES);
}

function pageOf(data: UnknownRecord): PageInfo {
  return pageMeta(data.pagination ?? data.page);
}

// ---- Attendance ---------------------------------------------------------------------------

export function parseAttendanceSummary(payload: unknown): AttendanceSummary {
  return parseEnvelope(payload, 'attendance summary', (data) => {
    const raw = record(data);
    return {
      totalAllocated: count(raw.totalAllocated),
      present: count(raw.present),
      absent: count(raw.absent),
      pending: count(raw.pending),
      attendancePercentage: num(raw.attendancePercentage),
      finalized: optionalBool(raw.finalized),
    };
  });
}

function attendanceRow(value: unknown): AttendanceRow {
  const raw = record(value);
  return {
    allocationId: text(raw.allocationId),
    studentId: text(raw.studentId),
    rollNumber: text(raw.rollNumber),
    studentName: text(raw.studentName),
    applicationNumber: nullableText(raw.applicationNumber),
    schoolName: nullableText(raw.schoolName),
    venueName: nullableText(raw.venueName),
    examDate: nullableText(raw.examDate),
    slotId: nullableText(raw.slotId),
    startTime: nullableText(raw.startTime),
    endTime: nullableText(raw.endTime),
    attendanceStatus: oneOf(raw.attendanceStatus, ATTENDANCE_STATUSES),
    checkInTime: nullableText(raw.checkInTime),
    method:
      raw.method === null || raw.method === undefined
        ? null
        : oneOf(raw.method, ATTENDANCE_METHODS),
    finalized: optionalBool(raw.finalized),
  };
}

export function parseAttendancePage(payload: unknown): AttendancePage {
  return parseEnvelope(payload, 'attendance list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(attendanceRow), page: pageOf(raw) };
  });
}

export function parseScanResult(payload: unknown): ScanResult {
  return parseEnvelope(payload, 'attendance scan', (data) => {
    const raw = record(data);
    return {
      studentId: text(raw.studentId),
      studentName: text(raw.studentName),
      rollNumber: text(raw.rollNumber),
      schoolName: nullableText(raw.schoolName),
      attendanceStatus: oneOf(raw.attendanceStatus, ATTENDANCE_STATUSES),
      checkInTime: nullableText(raw.checkInTime),
      method: oneOf(raw.method, ATTENDANCE_METHODS),
    };
  });
}

export function parseFinalizeAttendance(payload: unknown): FinalizeAttendanceResult {
  return parseEnvelope(payload, 'attendance finalization', (data) => {
    const raw = record(data);
    return {
      finalizedCount: count(raw.finalizedCount),
      markedAbsent: count(raw.markedAbsent),
    };
  });
}

// ---- Result configuration -----------------------------------------------------------------

export function parseResultConfig(payload: unknown): ResultConfig {
  return parseEnvelope(payload, 'result configuration', (data) => {
    const raw = record(data);
    return {
      examId: text(raw.examId),
      maximumMarks: num(raw.maximumMarks),
      qualifyingPercentage: num(raw.qualifyingPercentage),
      resultEntryOpensAt: nullableText(raw.resultEntryOpensAt),
      resultEntryClosesAt: nullableText(raw.resultEntryClosesAt),
      tieBreaker: oneOf(raw.tieBreaker, TIE_BREAKERS),
      winnerCount: count(raw.winnerCount),
      runnerUpCount: optionalCount(raw.runnerUpCount),
      leaderboardVisibility: oneOf(raw.leaderboardVisibility, LEADERBOARD_VISIBILITIES),
      allowPartialImport: optionalBool(raw.allowPartialImport),
      certificateTypes: oneOf(raw.certificateTypes, CERTIFICATE_RULES),
      pendingAttendancePolicy:
        raw.pendingAttendancePolicy === null || raw.pendingAttendancePolicy === undefined
          ? 'MARK_ABSENT'
          : oneOf(raw.pendingAttendancePolicy, PENDING_ATTENDANCE_POLICIES),
    };
  });
}

// ---- Results ------------------------------------------------------------------------------

function resultRow(value: unknown): ResultRow {
  const raw = record(value);
  return {
    studentId: text(raw.studentId),
    rollNumber: text(raw.rollNumber),
    studentName: text(raw.studentName),
    schoolName: nullableText(raw.schoolName),
    attendanceStatus: oneOf(raw.attendanceStatus, ATTENDANCE_STATUSES),
    maximumMarks: num(raw.maximumMarks),
    score: nullableNum(raw.score),
    percentage: nullableNum(raw.percentage),
    resultStatus: oneOf(raw.resultStatus, RESULT_STATUSES),
    resultId: nullableText(raw.resultId),
    version: nullableCount(raw.version),
    remarks: nullableText(raw.remarks),
  };
}

export function parseResultPage(payload: unknown): ResultPage {
  return parseEnvelope(payload, 'result list', (data) => {
    const raw = record(data);
    const summary = record(raw.summary);
    return {
      items: list(raw.items).map(resultRow),
      page: pageOf(raw),
      summary: {
        eligible: count(summary.eligible),
        entered: count(summary.entered),
        pending: count(summary.pending),
        finalized: count(summary.finalized),
        published: count(summary.published),
        rankingStatus: oneOf(summary.rankingStatus, RANKING_STATUSES),
      },
    };
  });
}

export function parseSavedResult(payload: unknown): SavedResult {
  return parseEnvelope(payload, 'saved result', (data) => {
    const raw = record(data);
    return {
      studentId: text(raw.studentId),
      score: num(raw.score),
      percentage: num(raw.percentage),
      resultStatus: oneOf(raw.resultStatus, RESULT_STATUSES),
    };
  });
}

/** The finalize/publish bodies only have to say whether anything changed; counts are optional. */
export function parseFinalizeResults(payload: unknown): FinalizeResultsResult {
  return parseEnvelope(payload, 'result finalization', (data) => {
    const raw = record(data);
    return { unchanged: optionalBool(raw.unchanged), finalized: optionalCount(raw.finalized) };
  });
}

export function parsePublishResults(payload: unknown): PublishResultsResult {
  return parseEnvelope(payload, 'result publication', (data) => {
    const raw = record(data);
    return {
      unchanged: optionalBool(raw.unchanged),
      published: optionalCount(raw.published),
      certificates: optionalCount(raw.certificates),
    };
  });
}

// ---- Bulk import --------------------------------------------------------------------------

function importError(value: unknown): ImportRowError {
  const raw = record(value);
  const cell = raw.value;
  return {
    row: count(raw.row),
    field: text(raw.field),
    value:
      typeof cell === 'string'
        ? cell
        : typeof cell === 'number' || typeof cell === 'boolean'
          ? String(cell)
          : null,
    message: text(raw.message),
  };
}

export function parseResultImport(payload: unknown): ResultImport {
  return parseEnvelope(payload, 'result import', (data) => {
    const raw = record(data);
    return {
      importId: text(raw.importId),
      status: oneOf(raw.status, IMPORT_STATUSES),
      totalRows: count(raw.totalRows),
      validRows: count(raw.validRows),
      invalidRows: count(raw.invalidRows),
      errors: list(raw.errors ?? []).map(importError),
    };
  });
}

export function parseImportConfirm(payload: unknown): ImportConfirmResult {
  return parseEnvelope(payload, 'result import confirmation', (data) => {
    const raw = record(data);
    return {
      processed: count(raw.processed),
      failed: count(raw.failed),
      status: oneOf(raw.status, IMPORT_STATUSES),
    };
  });
}

// ---- Rankings -----------------------------------------------------------------------------

function rankingRow(value: unknown): RankingRow {
  const raw = record(value);
  return {
    rank: nullableCount(raw.rank),
    categoryRank: nullableCount(raw.categoryRank),
    schoolRank: nullableCount(raw.schoolRank),
    studentId: text(raw.studentId),
    studentName: text(raw.studentName),
    rollNumber: text(raw.rollNumber),
    schoolName: nullableText(raw.schoolName),
    category: nullableText(raw.category),
    score: nullableNum(raw.score),
    maximumMarks: num(raw.maximumMarks),
    percentage: nullableNum(raw.percentage),
    result: oneOf(raw.result, FINAL_RESULTS),
    winnerType: winnerType(raw.winnerType),
  };
}

export function parseRankingPage(payload: unknown): RankingPage {
  return parseEnvelope(payload, 'ranking list', (data) => {
    const raw = record(data);
    const summary = record(raw.summary);
    return {
      items: list(raw.items).map(rankingRow),
      page: pageOf(raw),
      summary: {
        ranked: count(summary.ranked),
        qualified: count(summary.qualified),
        rankingVersion: nullableCount(summary.rankingVersion),
        calculatedAt: nullableText(summary.calculatedAt),
        status: oneOf(summary.status, RANKING_STATUSES),
      },
    };
  });
}

// ---- Certificates -------------------------------------------------------------------------

function adminCertificate(value: unknown): AdminCertificate {
  const raw = record(value);
  return {
    id: text(raw.id),
    certificateNumber: text(raw.certificateNumber),
    studentName: text(raw.studentName),
    rollNumber: nullableText(raw.rollNumber),
    type: oneOf(raw.type ?? raw.certificateType, CERTIFICATE_TYPES),
    status: oneOf(raw.status, CERTIFICATE_STATUSES),
    rank: nullableCount(raw.rank),
    issueDate: nullableText(raw.issueDate),
  };
}

export function parseCertificatePage(payload: unknown): CertificatePage {
  return parseEnvelope(payload, 'certificate list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(adminCertificate), page: pageOf(raw) };
  });
}

export function parseCertificateVerification(payload: unknown): CertificateVerification {
  return parseEnvelope(payload, 'certificate verification', (data) => {
    const raw = record(data);
    return {
      valid: bool(raw.valid),
      status: text(raw.status),
      certificateNumber: nullableText(raw.certificateNumber),
      studentName: nullableText(raw.studentName),
      examName: nullableText(raw.examName),
      level: nullableText(raw.level),
      achievement: nullableText(raw.achievement),
      rank: nullableCount(raw.rank),
      issueDate: nullableText(raw.issueDate),
    };
  });
}

// ---- Student ------------------------------------------------------------------------------

export function parseStudentResult(payload: unknown): StudentLevel3Result {
  return parseEnvelope(payload, 'Level 3 result', (data) => {
    const raw = record(data);
    if (!bool(raw.published)) {
      return {
        published: false,
        message:
          typeof raw.message === 'string' && raw.message.trim() !== ''
            ? raw.message
            : 'Results will be available after official publication.',
      };
    }
    return {
      published: true,
      examId: nullableText(raw.examId),
      examName: text(raw.examName),
      rollNumber: text(raw.rollNumber),
      score: nullableNum(raw.score),
      maximumMarks: num(raw.maximumMarks),
      percentage: nullableNum(raw.percentage),
      rank: nullableCount(raw.rank),
      categoryRank: nullableCount(raw.categoryRank),
      result: oneOf(raw.result, FINAL_RESULTS),
      winnerType: winnerType(raw.winnerType),
      certificateAvailable: bool(raw.certificateAvailable),
    };
  });
}

function leaderboardEntry(value: unknown): LeaderboardEntry {
  const raw = record(value);
  return {
    rank: count(raw.rank),
    studentName: text(raw.studentName),
    schoolName: nullableText(raw.schoolName),
    score: nullableNum(raw.score),
    category: nullableText(raw.category),
    winnerType: winnerType(raw.winnerType),
  };
}

export function parseLeaderboard(payload: unknown): LeaderboardPage {
  return parseEnvelope(payload, 'leaderboard', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(leaderboardEntry), page: pageOf(raw) };
  });
}

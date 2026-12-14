import { http } from '@/services/api/api-client';
import {
  LEVEL_3_RESULTS_ADMIN_ENDPOINTS as ADMIN,
  LEVEL_3_RESULTS_PUBLIC_ENDPOINTS as PUBLIC,
  LEVEL_3_RESULTS_STUDENT_ENDPOINTS as STUDENT,
} from '@/services/endpoints/level-3-results-endpoints';
import {
  type AttendancePage,
  type AttendanceQuery,
  type AttendanceSummary,
  type CertificatePage,
  type CertificateVerification,
  type FinalizeAttendanceResult,
  type FinalizeResultsResult,
  type ImportConfirmResult,
  type LeaderboardPage,
  type ManualAttendanceInput,
  type PublishResultsResult,
  type RankingPage,
  type RankingQuery,
  type ResultConfig,
  type ResultConfigInput,
  type ResultImport,
  type ResultPage,
  type ResultQuery,
  type SavedResult,
  type SaveResultInput,
  type ScanResult,
  type StudentLevel3Result,
} from '@/types/level3-results';

import {
  parseAttendancePage,
  parseAttendanceSummary,
  parseCertificatePage,
  parseCertificateVerification,
  parseFinalizeAttendance,
  parseFinalizeResults,
  parseImportConfirm,
  parseLeaderboard,
  parsePublishResults,
  parseRankingPage,
  parseResultConfig,
  parseResultImport,
  parseResultPage,
  parseSavedResult,
  parseScanResult,
  parseStudentResult,
} from './level3-results-parsers';

export const LEVEL3_RESULTS_KEY = ['level3-results'] as const;
export const level3ResultsKey = (examId: string, ...rest: readonly unknown[]) =>
  [...LEVEL3_RESULTS_KEY, examId, ...rest] as const;
export const STUDENT_LEVEL3_RESULT_KEY = ['student', 'level3-result'] as const;

/** Query-string entries with a value only. */
export function compactParams(
  entries: Record<string, string | number | null | undefined>,
): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value === null || value === undefined) continue;
    const textValue = String(value).trim();
    if (textValue !== '') params[key] = textValue;
  }
  return params;
}

export const attendanceParams = (query: AttendanceQuery) =>
  compactParams({
    examId: query.examId,
    venueId: query.venueId,
    slotId: query.slotId,
    search: query.search,
    status: query.status,
    page: query.page,
    pageSize: query.pageSize,
  });

export const resultParams = (query: ResultQuery) =>
  compactParams({
    examId: query.examId,
    venueId: query.venueId,
    slotId: query.slotId,
    search: query.search,
    resultStatus: query.resultStatus,
    page: query.page,
    pageSize: query.pageSize,
  });

export const rankingParams = (query: RankingQuery) =>
  compactParams({
    examId: query.examId,
    search: query.search,
    page: query.page,
    pageSize: query.pageSize,
  });

/**
 * Admin side. Every call throws ApiError; lists are re-read after a change because what the
 * server now holds is the only truth.
 */
export const level3ResultsService = {
  async attendanceSummary(
    examId: string,
    venueId: string | null,
    slotId: string | null,
    signal?: AbortSignal,
  ): Promise<AttendanceSummary> {
    return parseAttendanceSummary(
      await http.get<unknown>(ADMIN.attendanceSummary, {
        signal,
        params: compactParams({ examId, venueId, slotId }),
      }),
    );
  },

  async attendanceStudents(query: AttendanceQuery, signal?: AbortSignal): Promise<AttendancePage> {
    return parseAttendancePage(
      await http.get<unknown>(ADMIN.attendanceStudents, {
        signal,
        params: attendanceParams(query),
      }),
    );
  },

  async scan(examId: string, slotId: string, qrToken: string): Promise<ScanResult> {
    return parseScanResult(
      await http.post<unknown>(ADMIN.attendanceScan, { examId, slotId, qrToken }),
    );
  },

  async markAttendance(examId: string, input: ManualAttendanceInput): Promise<void> {
    await http.post<unknown>(ADMIN.attendanceManual, {
      examId,
      allocationId: input.allocationId,
      status: input.status,
      reason: input.reason,
    });
  },

  async finalizeAttendance(
    examId: string,
    venueId: string | null,
    slotId: string | null,
  ): Promise<FinalizeAttendanceResult> {
    return parseFinalizeAttendance(
      await http.post<unknown>(ADMIN.attendanceFinalize, {
        examId,
        ...(venueId ? { venueId } : {}),
        ...(slotId ? { slotId } : {}),
      }),
    );
  },

  async fetchConfig(examId: string, signal?: AbortSignal): Promise<ResultConfig> {
    return parseResultConfig(
      await http.get<unknown>(ADMIN.resultConfig, { signal, params: { examId } }),
    );
  },

  async saveConfig(examId: string, input: ResultConfigInput): Promise<ResultConfig> {
    return parseResultConfig(await http.put<unknown>(ADMIN.resultConfig, { examId, ...input }));
  },

  async fetchResults(query: ResultQuery, signal?: AbortSignal): Promise<ResultPage> {
    return parseResultPage(
      await http.get<unknown>(ADMIN.results, { signal, params: resultParams(query) }),
    );
  },

  async saveResult(examId: string, input: SaveResultInput): Promise<SavedResult> {
    return parseSavedResult(
      await http.post<unknown>(ADMIN.results, {
        examId,
        studentId: input.studentId,
        score: input.score,
        ...(input.remarks.trim() !== '' ? { remarks: input.remarks.trim() } : {}),
      }),
    );
  },

  async correctResult(resultId: string, score: number, reason: string): Promise<void> {
    await http.put<unknown>(ADMIN.correct(resultId), { score, reason });
  },

  async downloadTemplate(examId: string): Promise<Blob> {
    return http.get<Blob>(ADMIN.importTemplate, { params: { examId }, responseType: 'blob' });
  },

  async uploadImport(examId: string, file: File): Promise<ResultImport> {
    const body = new FormData();
    body.append('examId', examId);
    body.append('file', file);
    return parseResultImport(await http.post<unknown>(ADMIN.importUpload, body));
  },

  async fetchImport(importId: string, signal?: AbortSignal): Promise<ResultImport> {
    return parseResultImport(await http.get<unknown>(ADMIN.importStatus(importId), { signal }));
  },

  async downloadImportErrors(importId: string): Promise<Blob> {
    return http.get<Blob>(ADMIN.importErrors(importId), { responseType: 'blob' });
  },

  async confirmImport(importId: string, allowPartial: boolean): Promise<ImportConfirmResult> {
    return parseImportConfirm(
      await http.post<unknown>(ADMIN.importConfirm(importId), { allowPartial }),
    );
  },

  async finalizeResults(examId: string): Promise<FinalizeResultsResult> {
    return parseFinalizeResults(await http.post<unknown>(ADMIN.finalizeResults, { examId }));
  },

  async calculateRankings(examId: string): Promise<void> {
    await http.post<unknown>(ADMIN.calculateRankings, { examId });
  },

  async fetchRankings(query: RankingQuery, signal?: AbortSignal): Promise<RankingPage> {
    return parseRankingPage(
      await http.get<unknown>(ADMIN.rankings, { signal, params: rankingParams(query) }),
    );
  },

  async publishResults(examId: string): Promise<PublishResultsResult> {
    return parsePublishResults(await http.post<unknown>(ADMIN.publishResults, { examId }));
  },

  async fetchCertificates(
    examId: string,
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<CertificatePage> {
    return parseCertificatePage(
      await http.get<unknown>(ADMIN.certificates, {
        signal,
        params: compactParams({ examId, page, pageSize }),
      }),
    );
  },
};

/** Student side: the student is the session, no student id is ever sent. */
export const studentLevel3ResultsService = {
  async fetchResult(signal?: AbortSignal): Promise<StudentLevel3Result> {
    return parseStudentResult(await http.get<unknown>(STUDENT.result, { signal }));
  },

  async downloadCertificate(): Promise<Blob> {
    return http.get<Blob>(STUDENT.certificate, { responseType: 'blob' });
  },

  async fetchLeaderboard(
    examId: string,
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<LeaderboardPage> {
    return parseLeaderboard(
      await http.get<unknown>(STUDENT.leaderboard, {
        signal,
        params: compactParams({ examId, page, pageSize }),
      }),
    );
  },
};

/** Public: no session; the server returns only what is needed to validate a certificate. */
export const certificateVerificationService = {
  async verify(certificateNumber: string, signal?: AbortSignal): Promise<CertificateVerification> {
    return parseCertificateVerification(
      await http.get<unknown>(PUBLIC.verifyCertificate(certificateNumber), { signal }),
    );
  },
};

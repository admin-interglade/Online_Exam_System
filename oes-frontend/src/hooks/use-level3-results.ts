import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  certificateVerificationService,
  LEVEL3_RESULTS_KEY,
  level3ResultsKey,
  level3ResultsService,
  STUDENT_LEVEL3_RESULT_KEY,
  studentLevel3ResultsService,
} from '@/services/level3-results/level3-results-service';
import {
  type AttendanceQuery,
  type ManualAttendanceInput,
  type RankingQuery,
  type ResultConfigInput,
  type ResultQuery,
  type SaveResultInput,
} from '@/types/level3-results';

/**
 * Level 3 attendance and result queries and mutations. The pages render their own loading and
 * error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

const listOptions = {
  placeholderData: keepPreviousData,
  retry: retryServerErrors,
  meta: OWN_ERROR_UI,
} as const;

// ---- Admin queries ------------------------------------------------------------------------

export function useAttendanceSummary(
  examId: string,
  venueId: string | null,
  slotId: string | null,
) {
  return useQuery({
    queryKey: level3ResultsKey(examId, 'attendance-summary', venueId, slotId),
    queryFn: ({ signal }) =>
      level3ResultsService.attendanceSummary(examId, venueId, slotId, signal),
    enabled: examId !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useAttendanceStudents(query: AttendanceQuery) {
  return useQuery({
    queryKey: level3ResultsKey(query.examId, 'attendance', query),
    queryFn: ({ signal }) => level3ResultsService.attendanceStudents(query, signal),
    enabled: query.examId !== '',
    ...listOptions,
  });
}

export function useResultConfig(examId: string) {
  return useQuery({
    queryKey: level3ResultsKey(examId, 'config'),
    queryFn: ({ signal }) => level3ResultsService.fetchConfig(examId, signal),
    enabled: examId !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useResultList(query: ResultQuery) {
  return useQuery({
    queryKey: level3ResultsKey(query.examId, 'results', query),
    queryFn: ({ signal }) => level3ResultsService.fetchResults(query, signal),
    enabled: query.examId !== '',
    ...listOptions,
  });
}

export function useRankings(query: RankingQuery) {
  return useQuery({
    queryKey: level3ResultsKey(query.examId, 'rankings', query),
    queryFn: ({ signal }) => level3ResultsService.fetchRankings(query, signal),
    enabled: query.examId !== '',
    ...listOptions,
  });
}

export function useAdminCertificates(examId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: level3ResultsKey(examId, 'certificates', page, pageSize),
    queryFn: ({ signal }) => level3ResultsService.fetchCertificates(examId, page, pageSize, signal),
    enabled: examId !== '',
    ...listOptions,
  });
}

// ---- Admin mutations ----------------------------------------------------------------------

/**
 * A change anywhere in attendance, results, rankings or certificates can alter every other list
 * of the exam (summaries, ranking status), so all of them are re-read.
 */
function useExamAction<TInput, TResult>(
  examId: string,
  action: (input: TInput) => Promise<TResult>,
  alsoInvalidate: readonly (readonly unknown[])[] = [],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [...LEVEL3_RESULTS_KEY, examId] }),
        ...alsoInvalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ]);
    },
  });
}

export function useScanAttendance(examId: string) {
  return useExamAction(examId, (input: { slotId: string; qrToken: string }) =>
    level3ResultsService.scan(examId, input.slotId, input.qrToken),
  );
}

export function useMarkAttendance(examId: string) {
  return useExamAction(examId, (input: ManualAttendanceInput) =>
    level3ResultsService.markAttendance(examId, input),
  );
}

export function useFinalizeAttendance(examId: string) {
  return useExamAction(examId, (input: { venueId: string | null; slotId: string | null }) =>
    level3ResultsService.finalizeAttendance(examId, input.venueId, input.slotId),
  );
}

export function useSaveResultConfig(examId: string) {
  return useExamAction(examId, (input: ResultConfigInput) =>
    level3ResultsService.saveConfig(examId, input),
  );
}

export function useSaveResult(examId: string) {
  return useExamAction(examId, (input: SaveResultInput) =>
    level3ResultsService.saveResult(examId, input),
  );
}

export function useCorrectResult(examId: string) {
  return useExamAction(examId, (input: { resultId: string; score: number; reason: string }) =>
    level3ResultsService.correctResult(input.resultId, input.score, input.reason),
  );
}

export function useUploadImport(examId: string) {
  return useExamAction(examId, (file: File) => level3ResultsService.uploadImport(examId, file));
}

export function useConfirmImport(examId: string) {
  return useExamAction(examId, (input: { importId: string; allowPartial: boolean }) =>
    level3ResultsService.confirmImport(input.importId, input.allowPartial),
  );
}

export function useFinalizeResults(examId: string) {
  return useExamAction(examId, () => level3ResultsService.finalizeResults(examId));
}

export function useCalculateRankings(examId: string) {
  return useExamAction(examId, () => level3ResultsService.calculateRankings(examId));
}

/** Publication also changes the student's own result. */
export function usePublishResults(examId: string) {
  return useExamAction(examId, () => level3ResultsService.publishResults(examId), [
    STUDENT_LEVEL3_RESULT_KEY,
  ]);
}

// ---- Student and public -------------------------------------------------------------------

export function useStudentLevel3Result() {
  return useQuery({
    queryKey: STUDENT_LEVEL3_RESULT_KEY,
    queryFn: ({ signal }) => studentLevel3ResultsService.fetchResult(signal),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useStudentLeaderboard(examId: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: ['student', 'level3-leaderboard', examId, page, pageSize] as const,
    queryFn: ({ signal }) =>
      studentLevel3ResultsService.fetchLeaderboard(examId, page, pageSize, signal),
    enabled: examId !== '',
    ...listOptions,
  });
}

export function useCertificateVerification(certificateNumber: string) {
  return useQuery({
    queryKey: ['public', 'certificate-verification', certificateNumber] as const,
    queryFn: ({ signal }) => certificateVerificationService.verify(certificateNumber, signal),
    enabled: certificateNumber !== '',
    retry: retryServerErrors,
    staleTime: 0,
    meta: OWN_ERROR_UI,
  });
}

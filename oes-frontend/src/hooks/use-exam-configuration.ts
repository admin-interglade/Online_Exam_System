import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  examConfigurationQueryKey,
  examConfigurationService,
} from '@/services/student-categories/exam-configuration-service';
import { type ExamUpdateInput } from '@/types/student-categories';

/** R20: one exam's configuration. Idle until an exam id is given. */
export function useExamConfiguration(examId: string | null) {
  return useQuery({
    queryKey: examConfigurationQueryKey(examId ?? ''),
    queryFn: ({ signal }) => examConfigurationService.fetchExam(examId ?? '', signal),
    enabled: examId !== null,
    retry: (failureCount: number, error: ApiError) => !error.isClientError && failureCount < 2,
    meta: { suppressErrorNotification: true },
  });
}

/**
 * R22: saves an exam's age range, then re-reads the exam so the screen shows what the backend
 * stored. Never retried; the mutation settles only after the re-read.
 */
export function useUpdateExamConfiguration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: { id: string; input: ExamUpdateInput }) =>
      examConfigurationService.updateExam(request.id, request.input),
    retry: false,
    meta: { suppressErrorNotification: true },
    onSuccess: (_result, request) =>
      queryClient.invalidateQueries({ queryKey: examConfigurationQueryKey(request.id) }),
  });
}

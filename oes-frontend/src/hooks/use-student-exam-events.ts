import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  STUDENT_EXAM_EVENT_QUERY_KEYS as KEYS,
  studentExamEventService,
} from '@/services/exam-scheduling/exam-scheduling-service';

const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/** Events the signed-in student may see. Refetched on focus so availability stays current. */
export const STUDENT_EVENTS_PAGE_SIZE = 20;

export function useStudentExamEvents(page: number) {
  return useQuery({
    queryKey: KEYS.list(page),
    queryFn: ({ signal }) =>
      studentExamEventService.fetchEvents({ page, pageSize: STUDENT_EVENTS_PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useStudentExamEvent(id: string) {
  return useQuery({
    queryKey: KEYS.detail(id),
    queryFn: ({ signal }) => studentExamEventService.fetchEvent(id, signal),
    enabled: id !== '',
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/**
 * Self-selects a slot. It is never retried automatically (a second attempt could race for the
 * last place), and a refused booking re-reads availability so the student can choose again.
 */
export function useRegisterForSlot(eventId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEYS.detail(eventId) }),
      queryClient.invalidateQueries({ queryKey: KEYS.lists() }),
    ]);
  return useMutation({
    retry: false,
    meta: OWN_ERROR_UI,
    mutationFn: (slotId: string) => studentExamEventService.register(eventId, slotId),
    onSuccess: refresh,
    onError: refresh,
  });
}

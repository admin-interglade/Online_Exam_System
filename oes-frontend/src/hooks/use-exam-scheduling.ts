import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  EXAM_SCHEDULING_QUERY_KEYS as KEYS,
  examSchedulingService,
} from '@/services/exam-scheduling/exam-scheduling-service';
import {
  type AssignmentQuery,
  type EligibleStudentQuery,
  type EventInput,
  type EventUpdateInput,
  type ExamEventQuery,
  type RescheduleInput,
  type SlotInput,
} from '@/types/exam-scheduling';
import { zonedDayBoundary } from '@/utils/zoned-time';

/**
 * Exam scheduling queries and mutations. The screens render their own loading, empty and error
 * states, so the global error toast is suppressed. Every change re-reads the event: the answer
 * of the write is never trusted as the new state.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const OPTIONS_STALE_MS = 5 * 60_000;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;
const NO_RETRY = { retry: false, meta: OWN_ERROR_UI } as const;

export function useSchedulingOptions() {
  return useQuery({
    queryKey: KEYS.options(),
    queryFn: ({ signal }) => examSchedulingService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Idle until the organization's time zone is known: the date filters depend on it. */
export function useExamEvents(query: ExamEventQuery, timeZone: string | null) {
  return useQuery({
    queryKey: KEYS.list(query, timeZone ?? ''),
    queryFn: ({ signal }) => {
      const zone = timeZone ?? 'UTC';
      return examSchedulingService.fetchEvents(
        query,
        {
          from: query.from ? zonedDayBoundary(query.from, 'start', zone) : null,
          to: query.to ? zonedDayBoundary(query.to, 'end', zone) : null,
        },
        signal,
      );
    },
    enabled: timeZone !== null,
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useExamEvent(id: string, enabled = true) {
  return useQuery({
    queryKey: KEYS.detail(id),
    queryFn: ({ signal }) => examSchedulingService.fetchEvent(id, signal),
    enabled: enabled && id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useEligibleStudents(id: string, query: EligibleStudentQuery, enabled = true) {
  return useQuery({
    queryKey: KEYS.eligible(id, query),
    queryFn: ({ signal }) => examSchedulingService.fetchEligibleStudents(id, query, signal),
    enabled: enabled && id !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useEventAssignments(id: string, query: AssignmentQuery, enabled = true) {
  return useQuery({
    queryKey: KEYS.assignments(id, query),
    queryFn: ({ signal }) => examSchedulingService.fetchAssignments(id, query, signal),
    enabled: enabled && id !== '',
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useEventHistory(id: string, enabled = true) {
  return useQuery({
    queryKey: KEYS.history(id),
    queryFn: ({ signal }) => examSchedulingService.fetchHistory(id, signal),
    enabled: enabled && id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Marks everything about one event stale (the event, its lists, assignments and history). */
export function useRefreshEvent() {
  const queryClient = useQueryClient();
  return (id: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEYS.detail(id) }),
      queryClient.invalidateQueries({ queryKey: KEYS.lists() }),
      queryClient.invalidateQueries({ queryKey: [...KEYS.all, 'eligible', id] }),
      queryClient.invalidateQueries({ queryKey: KEYS.assignments(id) }),
      queryClient.invalidateQueries({ queryKey: KEYS.history(id) }),
    ]);
}

export function useCreateExamEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (input: EventInput) => examSchedulingService.createEvent(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEYS.lists() }),
  });
}

export function useUpdateExamEvent(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (request: { input: EventUpdateInput; expectedUpdatedAt: string }) =>
      examSchedulingService.updateEvent(id, request.input, request.expectedUpdatedAt),
    onSuccess: () => refresh(id),
  });
}

export function useScheduleExamEvent(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (expectedUpdatedAt: string) =>
      examSchedulingService.scheduleEvent(id, expectedUpdatedAt),
    onSuccess: () => refresh(id),
  });
}

/** `preview` asks for the impact only: nothing is saved, so nothing is refreshed. */
export function useRescheduleExamEvent(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (request: { input: RescheduleInput; preview: boolean }) =>
      examSchedulingService.reschedule(id, request.input, request.preview),
    onSuccess: (_result, request) => (request.preview ? undefined : refresh(id)),
  });
}

export function useCancelExamEvent(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (input: { reason: string; expectedUpdatedAt: string }) =>
      examSchedulingService.cancelEvent(id, input),
    onSuccess: () => refresh(id),
  });
}

export function useCreateSlot(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (input: SlotInput) => examSchedulingService.createSlot(id, input),
    onSuccess: () => refresh(id),
  });
}

export function useUpdateSlot(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (request: {
      slotId: string;
      input: Partial<SlotInput>;
      expectedUpdatedAt: string;
    }) =>
      examSchedulingService.updateSlot(
        id,
        request.slotId,
        request.input,
        request.expectedUpdatedAt,
      ),
    onSuccess: () => refresh(id),
  });
}

export function useDeleteSlot(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (slotId: string) => examSchedulingService.deleteSlot(id, slotId),
    onSuccess: () => refresh(id),
  });
}

export function useAssignStudents(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (request: { slotId: string; studentIds: readonly string[] }) =>
      examSchedulingService.assignStudents(id, request.slotId, request.studentIds),
    onSuccess: () => refresh(id),
    // A refused assignment (full slot, closed registration) leaves availability stale: re-read.
    onError: () => refresh(id),
  });
}

export function useMoveAssignment(id: string) {
  const refresh = useRefreshEvent();
  return useMutation({
    ...NO_RETRY,
    mutationFn: (request: { registrationId: string; slotId: string }) =>
      examSchedulingService.moveAssignment(id, request.registrationId, request.slotId),
    onSuccess: () => refresh(id),
    onError: () => refresh(id),
  });
}

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { STUDENT_QUERY_KEYS, studentAdminService } from '@/services/students/student-admin-service';
import {
  type ChangeRequestStatus,
  type MergeRequest,
  type StudentDetail,
  type StudentListQuery,
  type UpdateStudentRequest,
} from '@/types/students';

/**
 * Central student management queries (oes-backend ADR 0010). Each detail section has its own
 * query, so it loads and fails on its own. Pages render their own errors (no global toast).
 * Every change refreshes the student, its sections, the list and the request queue.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useStudentOptions() {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.options(),
    queryFn: ({ signal }) => studentAdminService.fetchOptions(signal),
    staleTime: 10 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

export function useStudents(query: StudentListQuery) {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => studentAdminService.fetchStudents(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useStudent(id: string) {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.student(id),
    queryFn: ({ signal }) => studentAdminService.fetchStudent(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

const SECTION_FETCHERS = {
  payments: (id: string, signal?: AbortSignal) => studentAdminService.fetchPayments(id, signal),
  attempts: (id: string, signal?: AbortSignal) => studentAdminService.fetchAttempts(id, signal),
  results: (id: string, signal?: AbortSignal) => studentAdminService.fetchResults(id, signal),
  proctoring: (id: string, signal?: AbortSignal) => studentAdminService.fetchProctoring(id, signal),
  history: (id: string, signal?: AbortSignal) => studentAdminService.fetchHistory(id, signal),
} as const;

type SectionName = keyof typeof SECTION_FETCHERS;

export function useStudentSection<S extends SectionName>(id: string, section: S, enabled = true) {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.section(id, section),
    queryFn: ({ signal }) =>
      SECTION_FETCHERS[section](id, signal) as Promise<
        Awaited<ReturnType<(typeof SECTION_FETCHERS)[S]>>
      >,
    enabled,
    meta: OWN_ERROR_UI,
  });
}

export function useMergePreview(sourceId: string | null, targetId: string | null) {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.mergePreview(sourceId ?? '', targetId ?? ''),
    queryFn: ({ signal }) =>
      studentAdminService.previewMerge(sourceId ?? '', targetId ?? '', signal),
    enabled: sourceId !== null && targetId !== null && sourceId !== targetId,
    staleTime: 0,
    meta: OWN_ERROR_UI,
  });
}

export function useChangeRequests(status: ChangeRequestStatus, page: number, pageSize: number) {
  return useQuery({
    queryKey: STUDENT_QUERY_KEYS.changeRequests(status, page, pageSize),
    queryFn: ({ signal }) =>
      studentAdminService.fetchChangeRequests(status, page, pageSize, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return (students: readonly StudentDetail[]) => {
    for (const student of students) {
      void queryClient.invalidateQueries({ queryKey: STUDENT_QUERY_KEYS.student(student.id) });
      queryClient.setQueryData(STUDENT_QUERY_KEYS.student(student.id), student);
    }
    void queryClient.invalidateQueries({ queryKey: STUDENT_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({
      queryKey: [...STUDENT_QUERY_KEYS.all, 'change-requests'],
    });
  };
}

export function useUpdateStudent(id: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (request: UpdateStudentRequest) => studentAdminService.updateStudent(id, request),
    onSuccess: (result) => {
      refresh([result.student]);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useStudentStatus() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: 'deactivate' | 'reactivate';
      reason: string;
    }) =>
      action === 'deactivate'
        ? studentAdminService.deactivate(id, reason)
        : studentAdminService.reactivate(id, reason),
    onSuccess: (result) => {
      refresh([result.student]);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useMergeStudents() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (request: MergeRequest) => studentAdminService.merge(request),
    onSuccess: (result) => {
      refresh([result.source, result.target]);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useDecideChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      requestId,
      decision,
      reason,
    }: {
      requestId: string;
      decision: 'APPROVED' | 'REJECTED';
      reason: string;
    }) => studentAdminService.decide(requestId, decision, reason),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: STUDENT_QUERY_KEYS.student(result.request.student.id),
      });
      void queryClient.invalidateQueries({ queryKey: STUDENT_QUERY_KEYS.lists() });
      void queryClient.invalidateQueries({
        queryKey: [...STUDENT_QUERY_KEYS.all, 'change-requests'],
      });
    },
    meta: OWN_ERROR_UI,
  });
}

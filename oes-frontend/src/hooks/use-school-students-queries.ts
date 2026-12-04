import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  guardianConsentService,
  SCHOOL_STUDENT_QUERY_KEYS,
  schoolStudentsService,
} from '@/services/school-students/school-students-service';
import {
  type GiveConsentRequest,
  type RegisterSchoolStudentRequest,
  type SchoolStudentDetail,
  type SchoolStudentListQuery,
  type UpdateSchoolStudentRequest,
} from '@/types/school-students';

/**
 * School student management queries (School Admin, oes-backend ADR 0013). Pages render their own
 * errors (no global toast). Every change refreshes the student and the list.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useSchoolStudentOptions() {
  return useQuery({
    queryKey: SCHOOL_STUDENT_QUERY_KEYS.options(),
    queryFn: ({ signal }) => schoolStudentsService.fetchOptions(signal),
    staleTime: 10 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolStudents(query: SchoolStudentListQuery) {
  return useQuery({
    queryKey: SCHOOL_STUDENT_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => schoolStudentsService.fetchStudents(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolStudent(id: string) {
  return useQuery({
    queryKey: SCHOOL_STUDENT_QUERY_KEYS.student(id),
    queryFn: ({ signal }) => schoolStudentsService.fetchStudent(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

/** The category and consent a date of birth and grade would get; off until both are set. */
export function useCategoryPreview(dateOfBirth: string | null, grade: number | null) {
  return useQuery({
    queryKey: SCHOOL_STUDENT_QUERY_KEYS.preview(dateOfBirth ?? '', grade ?? 0),
    queryFn: ({ signal }) =>
      schoolStudentsService.previewCategory(dateOfBirth ?? '', grade ?? 0, signal),
    enabled: dateOfBirth !== null && grade !== null,
    staleTime: 5 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

function useStudentChanged() {
  const queryClient = useQueryClient();
  return (student: SchoolStudentDetail) => {
    queryClient.setQueryData(SCHOOL_STUDENT_QUERY_KEYS.student(student.id), student);
    void queryClient.invalidateQueries({ queryKey: [...SCHOOL_STUDENT_QUERY_KEYS.all, 'list'] });
  };
}

export function useRegisterSchoolStudent() {
  const changed = useStudentChanged();
  return useMutation({
    mutationFn: (request: RegisterSchoolStudentRequest) => schoolStudentsService.register(request),
    onSuccess: (outcome) => {
      changed(outcome.student);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateSchoolStudent(id: string) {
  const changed = useStudentChanged();
  return useMutation({
    mutationFn: (request: UpdateSchoolStudentRequest) => schoolStudentsService.update(id, request),
    onSuccess: (outcome) => {
      changed(outcome.student);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useSchoolStudentStatus() {
  const changed = useStudentChanged();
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
        ? schoolStudentsService.deactivate(id, reason)
        : schoolStudentsService.reactivate(id, reason),
    onSuccess: changed,
    meta: OWN_ERROR_UI,
  });
}

export function useResendActivation() {
  const changed = useStudentChanged();
  return useMutation({
    mutationFn: (id: string) => schoolStudentsService.resendActivation(id),
    onSuccess: changed,
    meta: OWN_ERROR_UI,
  });
}

// --- the student's own guardian consent -----------------------------------------------------

export function useOwnGuardianConsent() {
  return useQuery({
    queryKey: SCHOOL_STUDENT_QUERY_KEYS.consent(),
    queryFn: ({ signal }) => guardianConsentService.fetch(signal),
    staleTime: 5 * 60 * 1000,
    meta: OWN_ERROR_UI,
  });
}

export function useGiveGuardianConsent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: GiveConsentRequest) => guardianConsentService.give(request),
    onSuccess: (consent) => {
      queryClient.setQueryData(SCHOOL_STUDENT_QUERY_KEYS.consent(), consent);
    },
    meta: OWN_ERROR_UI,
  });
}

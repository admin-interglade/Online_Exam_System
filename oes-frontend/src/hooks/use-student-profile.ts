import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { endSession } from '@/app/providers/app-services';
import { type ApiError } from '@/services/api/api-error';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import {
  PROFILE_CHANGE_REQUESTS_QUERY_KEY,
  STUDENT_PROFILE_QUERY_KEY,
  studentProfileService,
} from '@/services/student-profile/student-profile-service';
import {
  type ChangePasswordRequest,
  type SubmitProfileChangeRequest,
  type UpdateStudentProfileRequest,
} from '@/types/student-profile';

/** The page renders every error inline, so the global toast is suppressed. */
const INLINE_ERRORS_META = { suppressErrorNotification: true } as const;

export function useStudentProfile() {
  return useQuery({
    queryKey: STUDENT_PROFILE_QUERY_KEY,
    queryFn: ({ signal }) => studentProfileService.fetchProfile(signal),
    meta: INLINE_ERRORS_META,
  });
}

/**
 * Updates editable fields. The displayed profile changes only after the backend confirms, using
 * the profile it returns (never an optimistic guess).
 */
export function useUpdateStudentProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: UpdateStudentProfileRequest) =>
      studentProfileService.updateProfile(request),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSuccess: (profile) => {
      queryClient.setQueryData(STUDENT_PROFILE_QUERY_KEY, profile);
      void queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY });
    },
  });
}

/**
 * Never retried automatically: a wrong current password counts as a failed attempt. When the
 * backend's policy ends this session too, the app signs out (ADR 0007).
 */
export function useChangePassword() {
  return useMutation({
    mutationFn: (request: ChangePasswordRequest) => studentProfileService.changePassword(request),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSuccess: (result) => {
      if (result.signInRequired) endSession('password-changed');
    },
  });
}

/** The student's own profile change requests. */
export function useProfileChangeRequests() {
  return useQuery({
    queryKey: PROFILE_CHANGE_REQUESTS_QUERY_KEY,
    queryFn: ({ signal }) => studentProfileService.fetchChangeRequests(signal),
    retry: (failureCount: number, error: ApiError) => !error.isClientError && failureCount < 2,
    meta: INLINE_ERRORS_META,
  });
}

/** Never retried: a repeat would meet the "already waiting for review" conflict. */
export function useSubmitProfileChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: SubmitProfileChangeRequest) =>
      studentProfileService.submitChangeRequest(request),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSettled: () => queryClient.invalidateQueries({ queryKey: PROFILE_CHANGE_REQUESTS_QUERY_KEY }),
  });
}

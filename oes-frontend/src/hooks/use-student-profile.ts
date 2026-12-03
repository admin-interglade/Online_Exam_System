import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import {
  STUDENT_PROFILE_QUERY_KEY,
  studentProfileService,
} from '@/services/student-profile/student-profile-service';
import {
  type ChangePasswordRequest,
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

/** Never retried automatically: a wrong current password counts as a failed attempt. */
export function useChangePassword() {
  return useMutation({
    mutationFn: (request: ChangePasswordRequest) => studentProfileService.changePassword(request),
    retry: false,
    meta: INLINE_ERRORS_META,
  });
}

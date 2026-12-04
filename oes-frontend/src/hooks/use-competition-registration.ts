import { useMutation, useQueryClient } from '@tanstack/react-query';

import { competitionRegistrationService } from '@/services/competition-registration/competition-registration-service';
import { REGISTRATION_FEE_QUERY_KEY } from '@/services/payments/payment-service';
import { STUDENT_DASHBOARD_QUERY_KEY } from '@/services/student-dashboard/student-dashboard-service';
import { type CompetitionRegistrationRequest } from '@/types/competition-registration';

/**
 * Submits a competition registration. On success the dashboard and the fee are re-read, so the
 * payment page shows what the backend now says is due for this registration.
 */
export function useRegisterForCompetition(examId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CompetitionRegistrationRequest) =>
      competitionRegistrationService.register(examId, request),
    // The page shows its own error next to the form.
    meta: { suppressErrorNotification: true },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: STUDENT_DASHBOARD_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: REGISTRATION_FEE_QUERY_KEY }),
      ]);
    },
  });
}

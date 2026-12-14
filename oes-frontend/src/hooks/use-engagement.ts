import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { type ApiError } from '@/services/api/api-error';
import {
  ENGAGEMENT_CAMPAIGN_KEYS,
  engagementCampaignService,
  STUDENT_ENGAGEMENT_KEYS,
  studentEngagementService,
} from '@/services/engagement/engagement-service';
import {
  type Campaign,
  type CampaignInput,
  type CampaignListQuery,
  type CampaignStatus,
  type CampaignUpdate,
  type CommunicationPreferences,
  type EngagementNotificationQuery,
  type MetricsQuery,
} from '@/types/engagement';

/**
 * Engagement queries and mutations. The screens render their own loading, empty and error states,
 * so the global error toast is suppressed. Writes are never retried.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;
const retryServerErrors = (failureCount: number, error: ApiError) =>
  !error.isClientError && failureCount < 2;

/* ------------------------------ Admin ------------------------------ */

export function useCampaignOptions() {
  return useQuery({
    queryKey: ENGAGEMENT_CAMPAIGN_KEYS.options(),
    queryFn: ({ signal }) => engagementCampaignService.fetchOptions(signal),
    staleTime: 60_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useCampaigns(query: CampaignListQuery) {
  return useQuery({
    queryKey: ENGAGEMENT_CAMPAIGN_KEYS.list(query),
    queryFn: ({ signal }) => engagementCampaignService.fetchCampaigns(query, signal),
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

export function useCampaign(id: string) {
  return useQuery({
    queryKey: ENGAGEMENT_CAMPAIGN_KEYS.detail(id),
    queryFn: ({ signal }) => engagementCampaignService.fetchCampaign(id, signal),
    enabled: id !== '',
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Counts and rates for the dashboard; kept for a short while so a filter change is cheap. */
export function useEngagementMetrics(query: MetricsQuery) {
  return useQuery({
    queryKey: ENGAGEMENT_CAMPAIGN_KEYS.metrics(query),
    queryFn: ({ signal }) => engagementCampaignService.fetchMetrics(query, signal),
    placeholderData: keepPreviousData,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

function useAfterCampaignSave() {
  const queryClient = useQueryClient();
  return (campaign: Campaign) => {
    void queryClient.invalidateQueries({ queryKey: ENGAGEMENT_CAMPAIGN_KEYS.detail(campaign.id) });
    void queryClient.invalidateQueries({ queryKey: ENGAGEMENT_CAMPAIGN_KEYS.lists() });
  };
}

export function useCreateCampaign() {
  const after = useAfterCampaignSave();
  return useMutation({
    mutationFn: (input: CampaignInput) => engagementCampaignService.createCampaign(input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: after,
  });
}

export function useUpdateCampaign(id: string) {
  const after = useAfterCampaignSave();
  return useMutation({
    mutationFn: (input: CampaignUpdate) => engagementCampaignService.updateCampaign(id, input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: after,
  });
}

/** Pause or resume one campaign; the lists and its page are read again afterwards. */
export function useChangeCampaignStatus() {
  const after = useAfterCampaignSave();
  return useMutation({
    mutationFn: (request: { id: string; status: Extract<CampaignStatus, 'ACTIVE' | 'PAUSED'> }) =>
      engagementCampaignService.changeStatus(request.id, request.status),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: after,
  });
}

/* ------------------------------ Student ------------------------------ */

export function useEngagementNotifications(query: EngagementNotificationQuery) {
  return useQuery({
    queryKey: STUDENT_ENGAGEMENT_KEYS.notifications(query),
    queryFn: ({ signal }) => studentEngagementService.fetchNotifications(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Marks one opened on the server and returns where to go. Idempotent, never retried. */
export function useOpenEngagementNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => studentEngagementService.openNotification(id),
    retry: false,
    meta: OWN_ERROR_UI,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: [...STUDENT_ENGAGEMENT_KEYS.all, 'notifications'],
      }),
  });
}

export function useCommunicationPreferences() {
  return useQuery({
    queryKey: STUDENT_ENGAGEMENT_KEYS.preferences(),
    queryFn: ({ signal }) => studentEngagementService.fetchPreferences(signal),
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

/** Not optimistic: the saved values come from the server's answer. */
export function useSaveCommunicationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CommunicationPreferences) =>
      studentEngagementService.savePreferences(input),
    retry: false,
    meta: OWN_ERROR_UI,
    onSuccess: (saved) => {
      queryClient.setQueryData(STUDENT_ENGAGEMENT_KEYS.preferences(), saved);
      // Reminders depend on the preferences.
      void queryClient.invalidateQueries({ queryKey: STUDENT_ENGAGEMENT_KEYS.reminders() });
    },
  });
}

/** The server's upcoming reminders for the next eligible cycle. `enabled` skips the call. */
export function useReattemptReminders(enabled: boolean) {
  return useQuery({
    queryKey: STUDENT_ENGAGEMENT_KEYS.reminders(),
    queryFn: ({ signal }) => studentEngagementService.fetchReattemptReminders(signal),
    enabled,
    staleTime: 30_000,
    retry: retryServerErrors,
    meta: OWN_ERROR_UI,
  });
}

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  CONFIGURATION_QUERY_KEYS,
  configurationService,
} from '@/services/configuration/configuration-service';
import { type HistoryQuery, type SettingChange } from '@/types/configuration';

/** Configuration queries (oes-backend ADR 0011). Screens render their own error UI. */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useConfiguration() {
  return useQuery({
    queryKey: CONFIGURATION_QUERY_KEYS.settings(),
    queryFn: ({ signal }) => configurationService.fetchConfiguration(signal),
    meta: OWN_ERROR_UI,
  });
}

export function useConfigurationHistory(query: HistoryQuery) {
  return useQuery({
    queryKey: CONFIGURATION_QUERY_KEYS.history(query),
    queryFn: ({ signal }) => configurationService.fetchHistory(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

/** Saves a group; the cache gets the backend's saved values and the history refreshes. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      settings,
      acknowledgeSensitive,
    }: {
      settings: SettingChange[];
      acknowledgeSensitive: boolean;
    }) => configurationService.updateSettings(settings, acknowledgeSensitive),
    onSuccess: (result) => {
      queryClient.setQueryData(CONFIGURATION_QUERY_KEYS.settings(), result.configuration);
      void queryClient.invalidateQueries({ queryKey: CONFIGURATION_QUERY_KEYS.histories() });
      void queryClient.invalidateQueries({ queryKey: CONFIGURATION_QUERY_KEYS.banner() });
    },
    onError: () => {
      // Rejected attempts are recorded too.
      void queryClient.invalidateQueries({ queryKey: CONFIGURATION_QUERY_KEYS.histories() });
    },
    meta: OWN_ERROR_UI,
  });
}

/** The public maintenance banner; failures simply show no banner. */
export function useMaintenanceBanner() {
  return useQuery({
    queryKey: CONFIGURATION_QUERY_KEYS.banner(),
    queryFn: ({ signal }) => configurationService.fetchMaintenanceBanner(signal),
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

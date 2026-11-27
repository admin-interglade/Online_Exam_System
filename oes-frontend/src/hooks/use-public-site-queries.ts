import { useQuery } from '@tanstack/react-query';

import {
  PUBLIC_SITE_QUERY_KEYS,
  publicSiteService,
} from '@/services/public-site/public-site-service';

/** Admins can change these without a redeploy (OES-26), so keep them reasonably fresh. */
const PUBLIC_CONFIG_STALE_TIME_MS = 5 * 60 * 1000;

/** Each section shows its own inline error, so the global error toast is suppressed. */
const SECTION_QUERY_META = { suppressErrorNotification: true } as const;

export function useRegistrationFee() {
  return useQuery({
    queryKey: PUBLIC_SITE_QUERY_KEYS.registrationFee(),
    queryFn: ({ signal }) => publicSiteService.fetchRegistrationFee(signal),
    staleTime: PUBLIC_CONFIG_STALE_TIME_MS,
    meta: SECTION_QUERY_META,
  });
}

export function useExamCategories() {
  return useQuery({
    queryKey: PUBLIC_SITE_QUERY_KEYS.categories(),
    queryFn: ({ signal }) => publicSiteService.fetchCategories(signal),
    staleTime: PUBLIC_CONFIG_STALE_TIME_MS,
    meta: SECTION_QUERY_META,
  });
}

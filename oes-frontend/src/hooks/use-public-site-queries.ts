import { useMutation, useQuery } from '@tanstack/react-query';

import {
  PUBLIC_SITE_QUERY_KEYS,
  publicSiteService,
  SAMPLE_DATA_SOURCES,
} from '@/services/public-site/public-site-service';
import { type EligibilityCheckRequest, type EnquiryRequest } from '@/types/public-site';

/** Whether a public section is showing labelled sample data (see VITE_PUBLIC_SAMPLE_DATA). */
export const PUBLIC_SAMPLE_DATA = SAMPLE_DATA_SOURCES;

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

/**
 * Published exam schedules. Statuses depend on the clock, so the calendar also refreshes in
 * the background on the same cadence as the public configuration.
 */
export function useExamSchedules() {
  return useQuery({
    queryKey: PUBLIC_SITE_QUERY_KEYS.examSchedules(),
    queryFn: ({ signal }) => publicSiteService.fetchExamSchedules(signal),
    staleTime: PUBLIC_CONFIG_STALE_TIME_MS,
    refetchInterval: PUBLIC_CONFIG_STALE_TIME_MS,
    meta: SECTION_QUERY_META,
  });
}

export function useEligibilityOptions() {
  return useQuery({
    queryKey: PUBLIC_SITE_QUERY_KEYS.eligibilityOptions(),
    queryFn: ({ signal }) => publicSiteService.fetchEligibilityOptions(signal),
    staleTime: PUBLIC_CONFIG_STALE_TIME_MS,
    meta: SECTION_QUERY_META,
  });
}

/** Submits an eligibility check. The checker renders its own errors inline. */
export function useEligibilityCheck() {
  return useMutation({
    mutationFn: (request: EligibilityCheckRequest) => publicSiteService.checkEligibility(request),
    meta: SECTION_QUERY_META,
  });
}

/** Submits a contact / enquiry request (OES-32). The form renders its own errors inline. */
export function useSubmitEnquiry() {
  return useMutation({
    mutationFn: (request: EnquiryRequest) => publicSiteService.submitEnquiry(request),
    meta: SECTION_QUERY_META,
  });
}

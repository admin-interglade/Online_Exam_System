import { env } from '@/app/configuration/env';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { PUBLIC_SITE_ENDPOINTS } from '@/services/endpoints';
import {
  type EligibilityCheckRequest,
  type EligibilityFormOptions,
  type EligibilityResult,
  type EnquiryReceipt,
  type EnquiryRequest,
  type ExamCategory,
  type PublicExamSchedule,
  type RegistrationFee,
} from '@/types/public-site';

import {
  parseEligibilityOptions,
  parseEligibilityResult,
  parseEnquiryReceipt,
  parseExamSchedules,
} from './public-exam-parsers';

/**
 * Response mappers are PENDING BACKEND CONFIRMATION. Once the public configuration and
 * category contracts are agreed, replace these with narrowing parsers for the real payloads.
 * They are intentionally strict: an unconfirmed shape must never surface a guessed fee or
 * category to visitors.
 */
function mapRegistrationFee(_payload: unknown): RegistrationFee | null {
  return null;
}

function mapCategories(_payload: unknown): ExamCategory[] | null {
  return null;
}

/** React Query keys for public-site data. */
export const PUBLIC_SITE_QUERY_KEYS = {
  all: ['public-site'] as const,
  registrationFee: () => [...PUBLIC_SITE_QUERY_KEYS.all, 'registration-fee'] as const,
  categories: () => [...PUBLIC_SITE_QUERY_KEYS.all, 'categories'] as const,
  examSchedules: () => [...PUBLIC_SITE_QUERY_KEYS.all, 'exam-schedules'] as const,
  eligibilityOptions: () => [...PUBLIC_SITE_QUERY_KEYS.all, 'eligibility-options'] as const,
};

/**
 * True when the exam calendar / eligibility checker is served from the labelled sample
 * configuration (endpoint unconfirmed and VITE_PUBLIC_SAMPLE_DATA=true). The UI must say so.
 */
export const SAMPLE_DATA_SOURCES = {
  examSchedules: env.publicSampleData && !PUBLIC_SITE_ENDPOINTS.examSchedules,
  eligibility:
    env.publicSampleData &&
    !(PUBLIC_SITE_ENDPOINTS.eligibilityOptions && PUBLIC_SITE_ENDPOINTS.eligibilityCheck),
} as const;

/** Loaded on demand so the sample configuration never ships in the main bundle. */
const loadSampleApi = async () => (await import('./sample/sample-public-api')).samplePublicApi;

/**
 * Public, unauthenticated reads for the public website. Each call resolves to `null` when
 * the value is not published (including while the endpoint is unconfirmed), and throws
 * ApiError on a real failure so the UI can offer a retry.
 */
export const publicSiteService = {
  async fetchRegistrationFee(signal?: AbortSignal): Promise<RegistrationFee | null> {
    if (!PUBLIC_SITE_ENDPOINTS.registrationFee) return null;
    const payload = await http.get<unknown>(PUBLIC_SITE_ENDPOINTS.registrationFee, {
      signal,
      skipAuthHandling: true,
    });
    return mapRegistrationFee(payload);
  },

  async fetchCategories(signal?: AbortSignal): Promise<ExamCategory[] | null> {
    if (!PUBLIC_SITE_ENDPOINTS.categories) return null;
    const payload = await http.get<unknown>(PUBLIC_SITE_ENDPOINTS.categories, {
      signal,
      skipAuthHandling: true,
    });
    return mapCategories(payload);
  },

  /** Published schedules only; `null` when the calendar is not available yet. */
  async fetchExamSchedules(signal?: AbortSignal): Promise<PublicExamSchedule[] | null> {
    let payload: unknown;
    if (PUBLIC_SITE_ENDPOINTS.examSchedules) {
      payload = await http.get<unknown>(PUBLIC_SITE_ENDPOINTS.examSchedules, {
        signal,
        skipAuthHandling: true,
      });
    } else if (env.publicSampleData) {
      payload = await (await loadSampleApi()).getExamSchedules(signal);
    } else {
      return null;
    }
    return parseExamSchedules(payload);
  },

  /** Grades and exams for the checker; `null` when the checker is not available yet. */
  async fetchEligibilityOptions(signal?: AbortSignal): Promise<EligibilityFormOptions | null> {
    let payload: unknown;
    if (PUBLIC_SITE_ENDPOINTS.eligibilityOptions && PUBLIC_SITE_ENDPOINTS.eligibilityCheck) {
      payload = await http.get<unknown>(PUBLIC_SITE_ENDPOINTS.eligibilityOptions, {
        signal,
        skipAuthHandling: true,
      });
    } else if (env.publicSampleData) {
      payload = await (await loadSampleApi()).getEligibilityOptions(signal);
    } else {
      return null;
    }
    return parseEligibilityOptions(payload);
  },

  /** Asks the backend for an eligibility decision. Throws ApiError on any failure. */
  async checkEligibility(request: EligibilityCheckRequest): Promise<EligibilityResult> {
    let payload: unknown;
    if (!SAMPLE_DATA_SOURCES.eligibility && PUBLIC_SITE_ENDPOINTS.eligibilityCheck) {
      payload = await http.post<unknown>(PUBLIC_SITE_ENDPOINTS.eligibilityCheck, request, {
        skipAuthHandling: true,
      });
    } else if (env.publicSampleData) {
      payload = await (await loadSampleApi()).checkEligibility(request);
    } else {
      throw new ApiError('notFound', { cause: 'Eligibility endpoint is not configured' });
    }
    return parseEligibilityResult(payload);
  },

  /**
   * Submits a public enquiry (OES-32). Resolves only when the backend confirms it was saved,
   * and throws ApiError otherwise, including when the backend rejects the CAPTCHA token.
   */
  async submitEnquiry(request: EnquiryRequest): Promise<EnquiryReceipt> {
    const payload = await http.post<unknown>(
      PUBLIC_SITE_ENDPOINTS.contactRequests,
      {
        name: request.name,
        email: request.email,
        phone: request.phone,
        ...(request.school ? { school: request.school } : {}),
        enquiry_type: request.enquiryType,
        message: request.message,
        captcha_token: request.captchaToken,
      },
      { skipAuthHandling: true },
    );
    return parseEnquiryReceipt(payload);
  },
};

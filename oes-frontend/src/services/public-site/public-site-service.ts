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
  unwrapData,
} from './public-exam-parsers';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * `GET /public/registration-fee` → `{ data: { amount, currency } | null }` (amount in major
 * units). Strict: anything malformed is treated as "not published", never shown as a fee.
 */
export function mapRegistrationFee(payload: unknown): RegistrationFee | null {
  const fee = unwrapData(payload);
  if (!isRecord(fee)) return null;
  const { amount } = fee;
  const currency = readText(fee.currency);
  return typeof amount === 'number' &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    currency &&
    /^[A-Z]{3}$/.test(currency)
    ? { amount, currency }
    : null;
}

/** `GET /public/categories` → `{ data: [{ id, name, appliesTo }] }`; malformed items dropped. */
export function mapCategories(payload: unknown): ExamCategory[] | null {
  const list = unwrapData(payload);
  if (!Array.isArray(list)) return null;
  return list.flatMap((item): ExamCategory[] => {
    if (!isRecord(item)) return [];
    const id = readText(item.id);
    const name = readText(item.name);
    const appliesTo = readText(item.appliesTo);
    return id && name && appliesTo ? [{ id, name, appliesTo }] : [];
  });
}

/** The backend pages schedules; the calendar shows them all (the backend caps a page at 100). */
const EXAM_SCHEDULE_PAGE_SIZE = 100;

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
        params: { pageSize: EXAM_SCHEDULE_PAGE_SIZE },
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

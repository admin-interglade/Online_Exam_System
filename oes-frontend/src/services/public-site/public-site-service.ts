import { http } from '@/services/api/api-client';
import { PUBLIC_SITE_ENDPOINTS } from '@/services/endpoints';
import { type ExamCategory, type RegistrationFee } from '@/types/public-site';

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
};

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
};

import { type AxiosInstance } from 'axios';

import { normalizeApiError } from '@/services/api/api-error';
import { logger } from '@/utils/logger';

/**
 * Logs failed requests to the development log (no-op in production). Only method, URL,
 * status and kind are logged — never request bodies, headers or response payloads.
 */
export function installLoggingInterceptor(client: AxiosInstance): () => void {
  const id = client.interceptors.response.use(undefined, (error: unknown) => {
    const apiError = normalizeApiError(error);
    if (apiError.kind !== 'cancelled') {
      logger.warn('API request failed', {
        request: apiError.requestLabel,
        status: apiError.status,
        kind: apiError.kind,
      });
    }
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  });
  return () => {
    client.interceptors.response.eject(id);
  };
}

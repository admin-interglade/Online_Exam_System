import { type AxiosInstance, isAxiosError } from 'axios';

import { HTTP_STATUS } from '@/constants/http';

export interface AuthInterceptorHandlers {
  /** Called for every 401 response from a request not marked `skipAuthHandling`. */
  onUnauthorized: () => void;
}

/**
 * Routes 401 responses to the session layer so expiry is handled in one place.
 *
 * Token refresh is intentionally not implemented: the refresh strategy is PENDING BACKEND
 * CONFIRMATION. If the backend adopts refresh, implement a single-flight refresh here and
 * retry the original request once before calling `onUnauthorized`.
 *
 * @returns a function that removes the interceptor (used by tests and HMR).
 */
export function installAuthInterceptor(
  client: AxiosInstance,
  handlers: AuthInterceptorHandlers,
): () => void {
  const id = client.interceptors.response.use(undefined, (error: unknown) => {
    if (
      isAxiosError(error) &&
      error.response?.status === HTTP_STATUS.UNAUTHORIZED &&
      !error.config?.skipAuthHandling
    ) {
      handlers.onUnauthorized();
    }
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  });
  return () => {
    client.interceptors.response.eject(id);
  };
}

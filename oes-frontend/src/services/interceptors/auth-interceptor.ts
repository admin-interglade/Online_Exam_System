import { type AxiosInstance, isAxiosError } from 'axios';

import { HTTP_STATUS } from '@/constants/http';

export interface AuthInterceptorHandlers {
  /**
   * Renews the session (ADR 0007): resolves `true` when the backend confirmed it and set fresh
   * cookies, `false` when the session has ended (expired, revoked or invalid). Rejects on a
   * network or server failure, which says nothing about the session.
   */
  refresh: () => Promise<boolean>;
  /** Called once the session is known to have ended. */
  onUnauthorized: () => void;
}

/**
 * Routes 401 responses to the session layer so expiry is handled in one place.
 *
 * A 401 usually means the short-lived access token expired. The interceptor then renews it
 * once through the backend and retries the original request. Refreshes are single-flight: any
 * number of requests failing together share one refresh, so concurrent 401s can never race
 * each other into inconsistent sessions. If the refresh says the session has ended, the
 * session layer signs out (`onUnauthorized`) and the request fails.
 *
 * @returns a function that removes the interceptor (used by tests and HMR).
 */
export function installAuthInterceptor(
  client: AxiosInstance,
  handlers: AuthInterceptorHandlers,
): () => void {
  let inFlight: Promise<boolean> | null = null;
  const refreshOnce = (): Promise<boolean> => {
    inFlight ??= handlers.refresh().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  const id = client.interceptors.response.use(undefined, async (error: unknown) => {
    const rejection = error instanceof Error ? error : new Error(String(error));
    if (
      !isAxiosError(error) ||
      error.response?.status !== HTTP_STATUS.UNAUTHORIZED ||
      !error.config ||
      error.config.skipAuthHandling
    ) {
      throw rejection;
    }
    const original = error.config;
    if (original.authRetried) {
      // Fresh tokens and still 401: the session really has ended.
      handlers.onUnauthorized();
      throw rejection;
    }

    let renewed: boolean;
    try {
      renewed = await refreshOnce();
    } catch {
      // Network or server trouble during the refresh: keep the session, fail this request.
      throw rejection;
    }
    if (!renewed) {
      handlers.onUnauthorized();
      throw rejection;
    }
    return client.request({ ...original, authRetried: true });
  });
  return () => {
    client.interceptors.response.eject(id);
  };
}

import 'axios';

declare module 'axios' {
  interface AxiosRequestConfig {
    /**
     * Opt a request out of global 401 handling (session-expired redirect). Use only for
     * calls whose 401 is an expected answer, such as the initial session probe.
     */
    skipAuthHandling?: boolean;
    /** Set on the one automatic retry after a token refresh; a second 401 ends the session. */
    authRetried?: boolean;
  }
}

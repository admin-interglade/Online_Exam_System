import axios, { type AxiosRequestConfig } from 'axios';

import { env } from '@/app/configuration/env';

import { normalizeApiError } from './api-error';

/**
 * The single HTTP client for the app. Feature services call `apiRequest` (or the verb
 * helpers below); components never import axios or build URLs themselves.
 *
 * Auth strategy (backend ADR 0002/0007): `withCredentials` sends the HttpOnly access and
 * refresh cookies. No token is ever read, stored or attached by frontend code; expired access
 * tokens are renewed by the auth interceptor.
 */
export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: env.apiTimeoutMs,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
  },
});

/**
 * Performs a request and returns the response body. Always throws ApiError on failure.
 * Pass the AbortSignal React Query provides so navigating away cancels the request.
 */
export async function apiRequest<TResponse>(config: AxiosRequestConfig): Promise<TResponse> {
  try {
    const response = await apiClient.request<TResponse>(config);
    return response.data;
  } catch (error: unknown) {
    throw normalizeApiError(error);
  }
}

/**
 * Like `apiRequest`, plus the response headers (lower-case names), for file downloads whose
 * name comes from `Content-Disposition`. Always throws ApiError on failure.
 */
export async function apiRequestWithHeaders(
  config: AxiosRequestConfig,
): Promise<{ data: unknown; headers: Readonly<Record<string, string>> }> {
  try {
    const response = await apiClient.request<unknown>(config);
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers as Record<string, unknown>)) {
      if (typeof value === 'string') headers[name.toLowerCase()] = value;
    }
    return { data: response.data, headers };
  } catch (error: unknown) {
    throw normalizeApiError(error);
  }
}

type RequestOptions = Omit<AxiosRequestConfig, 'url' | 'method' | 'data'>;

export const http = {
  get: <T>(url: string, options?: RequestOptions) =>
    apiRequest<T>({ ...options, url, method: 'GET' }),
  post: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    apiRequest<T>({ ...options, url, data, method: 'POST' }),
  put: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    apiRequest<T>({ ...options, url, data, method: 'PUT' }),
  patch: <T>(url: string, data?: unknown, options?: RequestOptions) =>
    apiRequest<T>({ ...options, url, data, method: 'PATCH' }),
  /** DELETE may carry a JSON body (e.g. a reason) through `options.data`. */
  delete: <T>(url: string, options?: RequestOptions & { data?: unknown }) =>
    apiRequest<T>({ ...options, url, method: 'DELETE' }),
};

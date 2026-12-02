import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';

import { API_ERROR_MESSAGES, ApiError, normalizeApiError } from './api-error';

const config: InternalAxiosRequestConfig = {
  url: '/things',
  method: 'get',
  headers: new AxiosHeaders(),
};

function httpError(status: number, data: unknown = {}): AxiosError {
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, null, {
    status,
    statusText: '',
    data,
    headers: {},
    config,
  });
}

describe('normalizeApiError', () => {
  it.each([
    [400, 'validation'],
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'notFound'],
    [409, 'conflict'],
    [422, 'validation'],
    [429, 'rateLimited'],
    [500, 'server'],
    [503, 'server'],
  ] as const)('maps HTTP %i to %s', (status, kind) => {
    const error = normalizeApiError(httpError(status));
    expect(error.kind).toBe(kind);
    expect(error.status).toBe(status);
  });

  it('never exposes the backend message to the user', () => {
    const error = normalizeApiError(httpError(500, { message: 'SQL syntax error near users' }));
    expect(error.userMessage).toBe(API_ERROR_MESSAGES.server);
    expect(error.userMessage).not.toContain('SQL');
  });

  it('detects network failures, timeouts and cancellations', () => {
    expect(normalizeApiError(new AxiosError('x', 'ERR_NETWORK', config)).kind).toBe('network');
    expect(normalizeApiError(new AxiosError('x', 'ECONNABORTED', config)).kind).toBe('timeout');
    expect(normalizeApiError(new AxiosError('x', 'ERR_CANCELED', config)).kind).toBe('cancelled');
  });

  it('wraps unknown values and passes ApiError through unchanged', () => {
    expect(normalizeApiError(new Error('boom')).kind).toBe('unknown');
    const existing = new ApiError('forbidden', { status: 403 });
    expect(normalizeApiError(existing)).toBe(existing);
  });

  it('records the request for development logs', () => {
    expect(normalizeApiError(httpError(404)).requestLabel).toBe('GET /things');
  });
});

describe('backend error envelope', () => {
  it('reads the error code and field errors without the location prefix', () => {
    const error = normalizeApiError(
      httpError(409, {
        error: {
          code: 'CONFLICT',
          message: 'An account with these details already exists.',
          correlationId: 'abc',
          details: [
            { field: 'body.email', issue: 'Already registered.' },
            { field: 'query.page', issue: 'Too large.' },
            { issue: 'No field.' },
          ],
        },
      }),
    );
    expect(error.code).toBe('CONFLICT');
    expect(error.fieldErrors).toEqual([
      { field: 'email', issue: 'Already registered.' },
      { field: 'page', issue: 'Too large.' },
    ]);
    expect(error.userMessage).toBe(API_ERROR_MESSAGES.conflict);
  });

  it('ignores bodies in any other shape', () => {
    const error = normalizeApiError(httpError(400, { message: 'Bad', details: 'x' }));
    expect(error.code).toBeUndefined();
    expect(error.fieldErrors).toEqual([]);
  });
});

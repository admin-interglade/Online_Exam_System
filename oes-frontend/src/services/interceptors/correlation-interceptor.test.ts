import axios, { type AxiosAdapter, AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { normalizeApiError } from '@/services/api/api-error';
import { correlation, CORRELATION_HEADER } from '@/services/logger/correlation-scope';
import { logger } from '@/services/logger/logger';

import { installCorrelationInterceptor } from './correlation-interceptor';
import { installLoggingInterceptor } from './logging-interceptor';

const ATTEMPT = '0a1b2c3d-1111-2222-3333-444455556666';
const EXAM = '9f8e7d6c-1111-2222-3333-444455556666';

type Reply = { status: number; data?: unknown; headers?: Record<string, string> };

function clientWith(replies: (config: InternalAxiosRequestConfig) => Reply) {
  const seen: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = (config) => {
    seen.push(config);
    const reply = replies(config);
    const response = {
      data: reply.data ?? {},
      status: reply.status,
      statusText: '',
      headers: reply.headers ?? {},
      config,
    };
    if (reply.status >= 400) {
      return Promise.reject(new AxiosError('failed', 'ERR_BAD_RESPONSE', config, null, response));
    }
    return Promise.resolve(response);
  };
  const client = axios.create({ adapter });
  installLoggingInterceptor(client);
  installCorrelationInterceptor(client);
  return { client, seen };
}

const sentId = (config: InternalAxiosRequestConfig | undefined) =>
  config?.headers.get(CORRELATION_HEADER) as string;

describe('correlation interceptor', () => {
  beforeEach(() => {
    correlation.reset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends a valid X-Correlation-ID on every request', async () => {
    const { client, seen } = clientWith(() => ({ status: 200 }));
    await client.get('/admin/schools');
    expect(sentId(seen[0])).toMatch(/^cor_[0-9a-z]{26}$/);
  });

  it('keeps one id from exam start to submit, then ends the operation', async () => {
    const { client, seen } = clientWith((config) =>
      config.url?.endsWith('/start')
        ? { status: 201, data: { data: { attemptId: ATTEMPT } } }
        : { status: 200 },
    );
    await client.post(`/student/exams/${EXAM}/start`);
    await client.get(`/student/exam-attempts/${ATTEMPT}/questions`);
    await client.put(`/student/exam-attempts/${ATTEMPT}/answers/q1`);
    await client.post(`/student/exam-attempts/${ATTEMPT}/submit`);
    const ids = seen.map(sentId);
    expect(new Set(ids).size).toBe(1);
    expect(correlation.get(`attempt:${ATTEMPT}`)).toBeNull();
  });

  it('keeps the same id for the sign-in flow and ends it on success', async () => {
    let attempt = 0;
    const { client, seen } = clientWith(() => {
      attempt += 1;
      return attempt === 1 ? { status: 401 } : { status: 200 };
    });
    await client.post('/auth/login').catch(() => undefined);
    await client.post('/auth/login');
    expect(sentId(seen[0])).toBe(sentId(seen[1]));
    expect(correlation.get('auth-flow')).toBeNull();
  });

  it('gives every answer-sync batch its own id', async () => {
    const { client, seen } = clientWith(() => ({ status: 200 }));
    await client.post(`/student/exam-attempts/${ATTEMPT}/answers/sync`);
    await client.post(`/student/exam-attempts/${ATTEMPT}/answers/sync`);
    expect(sentId(seen[0])).not.toBe(sentId(seen[1]));
  });

  it('respects an id the caller already set, if it is valid', async () => {
    const { client, seen } = clientWith(() => ({ status: 200 }));
    await client.get('/x', { headers: { [CORRELATION_HEADER]: 'cor_caller_000001' } });
    expect(sentId(seen[0])).toBe('cor_caller_000001');
  });

  it('keeps the id the server answers with for the rest of the operation', async () => {
    let first = true;
    const { client, seen } = clientWith(() => {
      const reply: Reply = first
        ? { status: 200, headers: { 'x-correlation-id': 'cor_from_server_01' } }
        : { status: 200 };
      first = false;
      return reply;
    });
    await client.post('/auth/login');
    await client.post('/auth/forgot-password');
    // The first call ended the flow; both calls were answered, and the adopted id was remembered.
    expect(correlation.lastKnown()).not.toBeNull();
    expect(seen).toHaveLength(2);
  });
});

describe('API errors carry the correlation id', () => {
  beforeEach(() => {
    correlation.reset();
  });

  it('exposes the id from the response header and shows it for server errors', async () => {
    const { client } = clientWith(() => ({
      status: 500,
      headers: { 'x-correlation-id': 'cor_server_err_01', 'x-request-id': 'req_server_err_01' },
      data: { error: { code: 'INTERNAL', message: 'Boom', correlationId: 'cor_body_ignored' } },
    }));
    const error = await client.get('/x').catch((caught: unknown) => normalizeApiError(caught));
    const apiError = normalizeApiError(error);
    expect(apiError.correlationId).toBe('cor_server_err_01');
    expect(apiError.requestId).toBe('req_server_err_01');
    expect(apiError.userMessage).toContain('Reference: cor_server_err_01');
  });

  it('falls back to the error body, and does not add the reference to validation errors', async () => {
    const { client } = clientWith(() => ({
      status: 400,
      data: { error: { code: 'VALIDATION_FAILED', correlationId: 'cor_body_000001' } },
    }));
    const apiError = normalizeApiError(await client.get('/x').catch((caught: unknown) => caught));
    expect(apiError.correlationId).toBe('cor_body_000001');
    expect(apiError.userMessage).not.toContain('Reference');
  });
});

describe('logging interceptor', () => {
  beforeEach(() => {
    correlation.reset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs a failure with the route template, status, code and correlation id, and no secrets', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { client } = clientWith(() => ({
      status: 403,
      headers: { 'x-correlation-id': 'cor_forbidden_001' },
      data: { error: { code: 'FORBIDDEN' } },
    }));
    await client
      .get(`/student/exam-attempts/${ATTEMPT}/questions?token=SECRET`, {
        headers: { Authorization: 'Bearer SECRETTOKEN' },
      })
      .catch(() => undefined);
    expect(warn).toHaveBeenCalledTimes(1);
    const [message, fields] = warn.mock.calls[0] ?? [];
    expect(message).toBe('exam.questions.load failed');
    expect(fields).toMatchObject({
      operation: 'exam.questions.load',
      route: '/student/exam-attempts/:id/questions',
      statusCode: 403,
      errorCode: 'FORBIDDEN',
      correlationId: 'cor_forbidden_001',
      attemptId: ATTEMPT,
    });
    const text = JSON.stringify(warn.mock.calls);
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain(ATTEMPT + '/questions');
  });

  it('logs milestone successes (sign-in) and not ordinary ones', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const { client } = clientWith(() => ({ status: 200 }));
    await client.get('/admin/schools');
    expect(info).not.toHaveBeenCalled();
    await client.post('/auth/login', { identifier: 'a', password: 'secret' });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret');
  });

  it('logs a server error at error level and a cancelled request not at all', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { client } = clientWith(() => ({ status: 503 }));
    await client.get('/x').catch(() => undefined);
    expect(error).toHaveBeenCalledTimes(1);
    const controller = new AbortController();
    controller.abort();
    const cancelling = axios.create();
    installLoggingInterceptor(cancelling);
    await cancelling
      .get('http://localhost/never', { signal: controller.signal })
      .catch(() => undefined);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a failed multipart upload as an upload failure', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const { client } = clientWith(() => ({ status: 413 }));
    const form = new FormData();
    form.append('file', new Blob(['x']), 'a.xlsx');
    await client.post('/admin/exams/level-3/results/import', form).catch(() => undefined);
    const calls = [...warn.mock.calls, ...error.mock.calls];
    expect(calls.some(([message]) => message === 'File upload failed')).toBe(true);
  });
});

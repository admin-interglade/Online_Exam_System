import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';

import { examRunnerService } from './exam-runner-service';
import { forgetSubmitKey, submitIdempotencyKey } from './submit-key';

const ATTEMPT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const SUBMIT_RESPONSE = {
  data: {
    attemptId: ATTEMPT,
    submissionId: 'sub-1',
    receiptNumber: 'REC-2026-000001',
    submissionType: 'MANUAL',
    status: 'SUBMITTED',
    submittedAt: '2026-12-12T10:00:00Z',
    autoSubmitted: false,
    answeredCount: 1,
    unansweredCount: 3,
    markedForReviewCount: 0,
  },
};

function sentKey(call: number, spy: { mock: { calls: unknown[][] } }): unknown {
  const body = spy.mock.calls[call]?.[1] as { idempotencyKey?: unknown } | undefined;
  return body?.idempotencyKey;
}

describe('submit idempotency key', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    forgetSubmitKey(ATTEMPT);
  });

  it('makes a valid key once per submit action and keeps it until it is forgotten', () => {
    const key = submitIdempotencyKey(ATTEMPT);
    expect(key).toMatch(/^[A-Za-z0-9_:.-]{8,100}$/);
    expect(key).toContain('SUB-');
    expect(submitIdempotencyKey(ATTEMPT)).toBe(key);
    forgetSubmitKey(ATTEMPT);
    expect(submitIdempotencyKey(ATTEMPT)).not.toBe(key);
  });

  it('sends the same key again after a lost connection, and a new one after the answer', async () => {
    const post = vi
      .spyOn(http, 'post')
      .mockRejectedValueOnce(new ApiError('network'))
      .mockRejectedValueOnce(new ApiError('server', { status: 503 }))
      .mockResolvedValueOnce(SUBMIT_RESPONSE)
      .mockResolvedValueOnce(SUBMIT_RESPONSE);

    await expect(examRunnerService.submit(ATTEMPT, 'MANUAL')).rejects.toBeInstanceOf(ApiError);
    await expect(examRunnerService.submit(ATTEMPT, 'MANUAL')).rejects.toBeInstanceOf(ApiError);
    const result = await examRunnerService.submit(ATTEMPT, 'AUTO');
    expect(result.submissionId).toBe('sub-1');
    // A lost response or a server error may have reached the server: the key is reused, also
    // when the timer later turns the same action into an automatic submit.
    expect(sentKey(1, post)).toBe(sentKey(0, post));
    expect(sentKey(2, post)).toBe(sentKey(0, post));
    expect(post.mock.calls[2]?.[1]).toMatchObject({ submissionType: 'AUTO' });

    // The server answered: the next submit action starts a new key.
    await examRunnerService.submit(ATTEMPT, 'MANUAL');
    expect(sentKey(3, post)).not.toBe(sentKey(0, post));
  });

  it('forgets the key when the server refused the request for good', async () => {
    const post = vi
      .spyOn(http, 'post')
      .mockRejectedValueOnce(new ApiError('conflict', { status: 409, code: 'EXAM_TIME_EXPIRED' }))
      .mockRejectedValueOnce(new ApiError('server', { status: 429 }))
      .mockResolvedValue(SUBMIT_RESPONSE);
    await expect(examRunnerService.submit(ATTEMPT, 'MANUAL')).rejects.toBeInstanceOf(ApiError);
    await expect(examRunnerService.submit(ATTEMPT, 'MANUAL')).rejects.toBeInstanceOf(ApiError);
    // 429 is "try again later": that key is kept for the retry.
    await examRunnerService.submit(ATTEMPT, 'MANUAL');
    expect(sentKey(1, post)).not.toBe(sentKey(0, post));
    expect(sentKey(2, post)).toBe(sentKey(1, post));
  });

  it('puts the key in the body only (no extra header the server may not allow)', async () => {
    const post = vi.spyOn(http, 'post').mockResolvedValue(SUBMIT_RESPONSE);
    await examRunnerService.submit(ATTEMPT, 'MANUAL');
    const options = post.mock.calls[0]?.[2] as { headers?: Record<string, string> } | undefined;
    expect(Object.keys(options?.headers ?? {})).toEqual(['X-Exam-Session-Id']);
  });
});

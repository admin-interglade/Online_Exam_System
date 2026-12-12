import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import {
  type RunnerAnswer,
  type SaveAnswerResult,
  type SyncAnswerInput,
  type SyncResult,
} from '@/types/exam-runner';

import { AnswerQueue, type PendingAnswer } from './answer-queue';
import { MemoryRecoveryStore, type RecoveryRecord } from './recovery-store';
import { type RunnerError } from './runner-model';

const ATTEMPT = 'attempt-1';
const A: RunnerAnswer = { optionId: 'a' };
const B: RunnerAnswer = { optionId: 'b' };

function saved(questionId: string, answer: RunnerAnswer | null, version: number): SaveAnswerResult {
  return {
    questionId,
    status: answer ? 'ANSWERED' : 'NOT_ANSWERED',
    markedForReview: false,
    savedAt: '2026-12-12T10:00:00.000Z',
    remainingTimeSeconds: 100,
    answer,
    serverVersion: version,
    clientVersion: version,
  };
}

function setup(overrides: { online?: boolean } = {}) {
  const state = { online: overrides.online ?? true };
  const store = new MemoryRecoveryStore();
  const sendOne = vi.fn<
    (q: string, a: RunnerAnswer | null, v: number) => Promise<SaveAnswerResult>
  >((q, a, v) => Promise.resolve(saved(q, a, v)));
  const sendBatch = vi.fn<(items: SyncAnswerInput[]) => Promise<SyncResult>>((items) =>
    Promise.resolve({
      synced: items.map((item) => ({
        questionId: item.questionId,
        serverVersion: item.clientVersion,
        clientVersion: item.clientVersion,
        status: 'SYNCED' as const,
        answerStatus: 'ANSWERED',
        savedAt: null,
      })),
      failed: [],
      remainingTimeSeconds: 50,
      serverTime: null,
    }),
  );
  const onSaved = vi.fn();
  const onStale = vi.fn();
  const onFatal = vi.fn<(error: RunnerError) => void>();
  const onReachable = vi.fn();
  let pending: ReadonlyMap<string, PendingAnswer> = new Map();
  const queue = new AnswerQueue({
    attemptId: ATTEMPT,
    store,
    sendOne,
    sendBatch,
    onSaved,
    onStale,
    onFatal,
    onChange: (next) => {
      pending = next;
    },
    onReachable,
    isOnline: () => state.online,
    random: () => 0.5,
    now: () => Date.parse('2026-12-12T10:00:00.000Z'),
  });
  return {
    queue,
    store,
    sendOne,
    sendBatch,
    onSaved,
    onStale,
    onFatal,
    onReachable,
    state,
    pending: () => pending,
  };
}

const stale = (body: Record<string, unknown>) =>
  new ApiError('conflict', {
    status: 409,
    code: 'STALE_ANSWER_VERSION',
    errorBody: { code: 'STALE_ANSWER_VERSION', ...body },
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the answer queue', () => {
  it('writes the answer to the device first, then sends it with its version', async () => {
    const t = setup();
    t.queue.save('q1', A);
    expect(await t.store.list(ATTEMPT)).toEqual([
      expect.objectContaining({ questionId: 'q1', clientVersion: 1, syncStatus: 'PENDING' }),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendOne).toHaveBeenCalledWith('q1', A, 1);
    expect(t.onSaved).toHaveBeenCalledWith('q1', A, 'ANSWERED', false);
    expect(t.queue.hasPending).toBe(false);
    expect(await t.store.list(ATTEMPT)).toEqual([
      expect.objectContaining({ syncStatus: 'SYNCED', serverVersion: 1 }),
    ]);
  });

  it('counts a version per question and continues from the server counter', async () => {
    const t = setup();
    t.queue.seedVersions([{ questionId: 'q1', clientVersion: 4 }]);
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    t.queue.save('q1', B);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendOne.mock.calls.map((call) => call[2])).toEqual([5, 6]);
  });

  it('does not send while offline, keeps the answer, and flushes oldest first in one request', async () => {
    const t = setup({ online: false });
    t.queue.save('q2', A);
    vi.setSystemTime(Date.now() + 1000);
    t.queue.save('q1', B);
    t.queue.save('q2', B); // a later change of q2 replaces its value, it moves to the end
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.sendOne).not.toHaveBeenCalled();
    expect([...t.pending().values()].every((p) => p.state === 'WAITING')).toBe(true);

    t.state.online = true;
    t.queue.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendBatch).toHaveBeenCalledTimes(1);
    const items = t.sendBatch.mock.calls[0]?.[0] ?? [];
    expect(items.map((item) => [item.questionId, item.clientVersion])).toEqual([
      ['q1', 1],
      ['q2', 2],
    ]);
    expect(t.queue.hasPending).toBe(false);
  });

  it('retries a network failure with a growing delay and never in a tight loop', async () => {
    const t = setup();
    t.sendOne.mockRejectedValue(new ApiError('network'));
    t.sendBatch.mockRejectedValue(new ApiError('network'));
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onReachable).toHaveBeenCalledWith(false);
    expect(t.pending().get('q1')?.state).toBe('WAITING');
    const calls = () => t.sendOne.mock.calls.length;
    expect(calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(2); // 1 s
    expect(calls()).toBe(2);
    await vi.advanceTimersByTimeAsync(1998);
    expect(calls()).toBe(2);
    await vi.advanceTimersByTimeAsync(3); // 2 s after the second failure
    expect(calls()).toBe(3);
    await vi.advanceTimersByTimeAsync(3997);
    expect(calls()).toBe(3);
    await vi.advanceTimersByTimeAsync(5); // 4 s after the third failure
    expect(calls()).toBe(4);
    // The answer was never dropped.
    expect(t.queue.hasPending).toBe(true);
  });

  it('sends the newest value when the student changes it while a request is in flight', async () => {
    const t = setup();
    let release: (value: SaveAnswerResult) => void = () => undefined;
    t.sendOne.mockImplementationOnce(
      () =>
        new Promise<SaveAnswerResult>((resolve) => {
          release = resolve;
        }),
    );
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    t.queue.save('q1', B);
    release(saved('q1', A, 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onSaved).not.toHaveBeenCalledWith('q1', A, expect.anything(), expect.anything());
    expect(t.sendOne).toHaveBeenLastCalledWith('q1', B, 2);
    expect(t.onSaved).toHaveBeenLastCalledWith('q1', B, 'ANSWERED', false);
  });

  it('lets the server win on a stale version and continues the counter above the server', async () => {
    const t = setup();
    t.sendOne.mockRejectedValueOnce(stale({ serverVersion: 5, clientVersion: 7, answer: B }));
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStale).toHaveBeenCalledWith('q1', B);
    expect(t.queue.hasPending).toBe(false);
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendOne).toHaveBeenLastCalledWith('q1', A, 8);
  });

  it('asks the screen to read the attempt again when a stale refusal carries no answer', async () => {
    const t = setup();
    t.sendOne.mockRejectedValueOnce(stale({}));
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStale).toHaveBeenCalledWith('q1', undefined);
  });

  it('handles a stale answer inside a bulk sync and the synced ones next to it', async () => {
    const t = setup({ online: false });
    t.queue.save('q1', A);
    t.queue.save('q2', B);
    t.sendBatch.mockResolvedValueOnce({
      synced: [
        {
          questionId: 'q2',
          serverVersion: 3,
          clientVersion: 1,
          status: 'DUPLICATE',
          answerStatus: 'ANSWERED',
          savedAt: null,
        },
      ],
      failed: [
        {
          questionId: 'q1',
          code: 'STALE_ANSWER_VERSION',
          serverVersion: 5,
          clientVersion: 9,
          answer: B,
          hasServerAnswer: true,
        },
      ],
      remainingTimeSeconds: 10,
      serverTime: null,
    });
    t.state.online = true;
    t.queue.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStale).toHaveBeenCalledWith('q1', B);
    expect(t.onSaved).toHaveBeenCalledWith('q2', B, 'ANSWERED', null);
    expect(t.queue.hasPending).toBe(false);
  });

  it('keeps a refused answer as failed until the student chooses again', async () => {
    const t = setup();
    t.sendOne.mockRejectedValueOnce(
      new ApiError('validation', { status: 400, code: 'INVALID_ANSWER' }),
    );
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.pending().get('q1')?.state).toBe('FAILED');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sendOne).toHaveBeenCalledTimes(1);
    t.queue.save('q1', B);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.pending().size).toBe(0);
  });

  it('stops and keeps the unsent answers as discarded when the attempt is over or taken over', async () => {
    const t = setup();
    t.sendOne.mockRejectedValueOnce(
      new ApiError('conflict', { status: 409, code: 'SESSION_REPLACED' }),
    );
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onFatal).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sessionReplaced' }));
    await t.queue.discardUnsent();
    expect(await t.store.list(ATTEMPT)).toEqual([
      expect.objectContaining({ questionId: 'q1', syncStatus: 'DISCARDED' }),
    ]);
    t.queue.save('q1', B);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendOne).toHaveBeenCalledTimes(1); // nothing is sent after the stop
    t.queue.reopen();
    t.queue.save('q1', B);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.sendOne).toHaveBeenCalledTimes(2);
  });

  it('flush resolves false while the connection is down and true once everything is sent', async () => {
    const t = setup();
    t.sendOne.mockRejectedValueOnce(new ApiError('network'));
    t.queue.save('q1', A);
    await vi.advanceTimersByTimeAsync(0);
    const first = t.queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(await first).toBe(true); // the retry inside flush goes through
    t.sendOne.mockRejectedValue(new ApiError('network'));
    t.queue.save('q2', B);
    await vi.advanceTimersByTimeAsync(0);
    const second = t.queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(await second).toBe(false);
    expect(t.queue.hasPending).toBe(true);
  });

  describe('recovery after a crash', () => {
    const record = (overrides: Partial<RecoveryRecord>): RecoveryRecord => ({
      attemptId: ATTEMPT,
      questionId: 'q1',
      answer: A,
      clientVersion: 3,
      serverVersion: null,
      syncStatus: 'PENDING',
      updatedAt: '2026-12-12T10:00:00.000Z',
      ...overrides,
    });

    it('brings back a local answer that is newer than the server and sends it', async () => {
      const t = setup();
      const restored = t.queue.hydrate([record({})], new Map([['q1', 2]]));
      expect(restored).toBe(1);
      expect(t.pending().get('q1')?.state).toBe('WAITING');
      t.queue.retryAll();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.sendOne).toHaveBeenCalledWith('q1', A, 3);
    });

    it('lets the server win when it already holds the same or a newer version', async () => {
      const t = setup();
      const restored = t.queue.hydrate([record({})], new Map([['q1', 3]]));
      expect(restored).toBe(0);
      expect(t.queue.hasPending).toBe(false);
      t.queue.save('q1', B);
      await vi.advanceTimersByTimeAsync(0);
      expect(t.sendOne).toHaveBeenLastCalledWith('q1', B, 4);
    });

    it('ignores discarded records but keeps their versions', () => {
      const t = setup();
      expect(t.queue.hydrate([record({ syncStatus: 'DISCARDED' })], new Map())).toBe(0);
    });
  });
});

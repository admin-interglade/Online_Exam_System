import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type ProctorEventInput } from '@/types/exam-runner';

import {
  type FailureAction,
  OUTBOX_BATCH_SIZE,
  OUTBOX_MAX_AGE_MS,
  ProctorOutbox,
} from './proctor-outbox';
import { batchResult } from './test-support';

const NOW = Date.parse('2026-12-12T10:00:00.000Z');
const event = (n: number, at = NOW): ProctorEventInput & { eventId: string } => ({
  eventType: 'RIGHT_CLICK',
  eventId: `event-${String(n).padStart(4, '0')}`,
  occurredAt: new Date(at).toISOString(),
});

/** A Storage-like map the tests can inspect (or make fail). */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const ok = (events: ProctorEventInput[]) => Promise.resolve(batchResult(events));
const retry = (): FailureAction => 'retry';
const discard = (): FailureAction => 'discard';

describe('the proctoring outbox', () => {
  it('keeps events across page loads and sends them once the server answers', async () => {
    const storage = memoryStorage();
    new ProctorOutbox('a1', storage, () => NOW).add(event(1));
    // The page is loaded again: a new outbox finds the event.
    const reloaded = new ProctorOutbox('a1', storage, () => NOW);
    expect(reloaded.size).toBe(1);
    const send = vi.fn(ok);
    await reloaded.flush(send, retry);
    expect(send).toHaveBeenCalledWith([event(1)]);
    expect(reloaded.size).toBe(0);
    expect(storage.map.size).toBe(0);
  });

  it('keeps one list per attempt, shared by two tabs', () => {
    const storage = memoryStorage();
    const tabA = new ProctorOutbox('a1', storage, () => NOW);
    const tabB = new ProctorOutbox('a1', storage, () => NOW);
    tabA.add(event(1));
    tabB.add(event(2));
    tabA.add(event(1)); // The same id again replaces, never doubles.
    expect(tabA.size).toBe(2);
    expect(new ProctorOutbox('a2', storage, () => NOW).size).toBe(0);
  });

  it('sends in batches, oldest first, until none are left', async () => {
    const outbox = new ProctorOutbox('a1', memoryStorage(), () => NOW);
    for (let n = 1; n <= OUTBOX_BATCH_SIZE + 3; n += 1) outbox.add(event(n));
    const send = vi.fn(ok);
    const results = vi.fn();
    await outbox.flush(send, retry, results);
    expect(send.mock.calls.map((call) => call[0].length)).toEqual([OUTBOX_BATCH_SIZE, 3]);
    expect(send.mock.calls[0]?.[0][0]?.eventId).toBe('event-0001');
    expect(results).toHaveBeenCalledTimes(2);
  });

  it('keeps a batch the network lost and lets go of one the server will never take', async () => {
    const outbox = new ProctorOutbox('a1', memoryStorage(), () => NOW);
    outbox.add(event(1));
    await outbox.flush(() => Promise.reject(new ApiError('network')), retry);
    expect(outbox.size).toBe(1);
    await outbox.flush(() => Promise.reject(new Error('refused')), discard);
    expect(outbox.size).toBe(0);
  });

  it('runs one flush at a time', async () => {
    const outbox = new ProctorOutbox('a1', memoryStorage(), () => NOW);
    outbox.add(event(1));
    let release: () => void = () => undefined;
    const send = vi.fn(
      (events: ProctorEventInput[]) =>
        new Promise<ReturnType<typeof batchResult>>((resolve) => {
          release = () => {
            resolve(batchResult(events));
          };
        }),
    );
    const first = outbox.flush(send, retry);
    await outbox.flush(send, retry);
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(outbox.size).toBe(0);
  });

  it('holds at most the limit, dropping the oldest, and forgets events too old to send', () => {
    const outbox = new ProctorOutbox('a1', memoryStorage(), () => NOW, 3);
    for (let n = 1; n <= 5; n += 1) outbox.add(event(n));
    expect(outbox.size).toBe(3);
    const later = new ProctorOutbox('a1', memoryStorage(), () => NOW + OUTBOX_MAX_AGE_MS + 1);
    later.add(event(9, NOW));
    expect(later.size).toBe(0);
  });

  it('falls back to memory when storage fails', async () => {
    const outbox = new ProctorOutbox(
      'a1',
      {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => undefined,
      },
      () => NOW,
    );
    outbox.add(event(1));
    outbox.add(event(2));
    expect(outbox.size).toBe(2);
    const send = vi.fn(ok);
    await outbox.flush(send, retry);
    expect(send).toHaveBeenCalledTimes(1);
    expect(outbox.size).toBe(0);
  });

  it('ignores stored data it does not recognise', () => {
    const storage = memoryStorage();
    storage.setItem(
      'oes.proctor-outbox.v1.a1',
      JSON.stringify([{ eventType: 'HACK', eventId: 'x', occurredAt: 'now' }, 42, event(1)]),
    );
    expect(new ProctorOutbox('a1', storage, () => NOW).size).toBe(1);
    storage.setItem('oes.proctor-outbox.v1.a2', '{not json');
    expect(new ProctorOutbox('a2', storage, () => NOW).size).toBe(0);
  });
});

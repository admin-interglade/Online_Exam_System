import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  IndexedDbRecoveryStore,
  MemoryRecoveryStore,
  RECOVERY_RETENTION_MS,
  type RecoveryRecord,
  type RecoveryStore,
} from './recovery-store';

import 'fake-indexeddb/auto';

const record = (overrides: Partial<RecoveryRecord> = {}): RecoveryRecord => ({
  attemptId: 'att-1',
  questionId: 'q-1',
  answer: { optionId: 'opt-1' },
  clientVersion: 1,
  serverVersion: null,
  syncStatus: 'PENDING',
  updatedAt: '2026-12-12T10:00:00.000Z',
  ...overrides,
});

const implementations: [string, () => RecoveryStore][] = [
  ['memory', () => new MemoryRecoveryStore()],
  ['IndexedDB', () => new IndexedDbRecoveryStore(new IDBFactory())],
];

describe.each(implementations)('the recovery store (%s)', (_name, create) => {
  it('keeps one record per attempt and question and replaces it on a new change', async () => {
    const store = create();
    await store.put(record());
    await store.put(record({ clientVersion: 2, answer: { optionId: 'opt-2' } }));
    await store.put(record({ questionId: 'q-2', answer: { text: '12' } }));
    await store.put(record({ attemptId: 'att-2' }));
    const mine = await store.list('att-1');
    expect(mine).toHaveLength(2);
    expect(mine.find((item) => item.questionId === 'q-1')).toMatchObject({
      clientVersion: 2,
      answer: { optionId: 'opt-2' },
    });
    expect(await store.list('att-2')).toHaveLength(1);
  });

  it('stores only the fields the contract allows (no question text, keys or tokens)', async () => {
    const store = create();
    await store.put(record());
    const [stored] = await store.list('att-1');
    expect(Object.keys(stored ?? {}).sort()).toEqual([
      'answer',
      'attemptId',
      'clientVersion',
      'questionId',
      'serverVersion',
      'syncStatus',
      'updatedAt',
    ]);
  });

  it('marks unsent records as discarded and leaves synced ones alone', async () => {
    const store = create();
    await store.put(record({ questionId: 'q-1', syncStatus: 'PENDING' }));
    await store.put(record({ questionId: 'q-2', syncStatus: 'FAILED' }));
    await store.put(record({ questionId: 'q-3', syncStatus: 'SYNCED' }));
    await store.discardUnsent('att-1');
    const byQuestion = Object.fromEntries(
      (await store.list('att-1')).map((item) => [item.questionId, item.syncStatus]),
    );
    expect(byQuestion).toEqual({ 'q-1': 'DISCARDED', 'q-2': 'DISCARDED', 'q-3': 'SYNCED' });
  });

  it('removes one record, a whole attempt and records older than the retention', async () => {
    const store = create();
    await store.put(record({ questionId: 'q-1' }));
    await store.put(record({ questionId: 'q-2' }));
    await store.put(record({ attemptId: 'att-2', updatedAt: '2026-12-01T00:00:00.000Z' }));
    await store.setLastSyncedAt('att-1', '2026-12-12T10:05:00.000Z');
    await store.remove('att-1', 'q-1');
    expect(await store.list('att-1')).toHaveLength(1);
    expect(await store.lastSyncedAt('att-1')).toBe('2026-12-12T10:05:00.000Z');
    await store.purgeOlderThan(RECOVERY_RETENTION_MS, Date.parse('2026-12-12T12:00:00.000Z'));
    expect(await store.list('att-2')).toHaveLength(0);
    expect(await store.list('att-1')).toHaveLength(1);
    await store.clearAttempt('att-1');
    expect(await store.list('att-1')).toHaveLength(0);
    expect(await store.lastSyncedAt('att-1')).toBeNull();
  });
});

describe('IndexedDB availability', () => {
  it('reports persistence and survives a new store on the same database', async () => {
    const factory = new IDBFactory();
    const first = new IndexedDbRecoveryStore(factory);
    expect(await first.isPersistent()).toBe(true);
    await first.put(record());
    const second = new IndexedDbRecoveryStore(factory);
    expect(await second.list('att-1')).toHaveLength(1);
  });

  it('falls back to memory (and says so) when the database cannot be opened', async () => {
    const broken = {
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    const store = new IndexedDbRecoveryStore(broken);
    expect(await store.isPersistent()).toBe(false);
    await store.put(record());
    expect(await store.list('att-1')).toHaveLength(1);
  });

  it('memory store reports it is not persistent', async () => {
    expect(await new MemoryRecoveryStore().isPersistent()).toBe(false);
  });
});

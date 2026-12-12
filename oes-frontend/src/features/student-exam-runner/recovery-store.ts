import { type RunnerAnswer } from '@/types/exam-runner';

/**
 * The browser-side recovery cache (docs/exam-recovery-api.md). It only helps when the network or
 * the browser fails: the server stays the source of truth. A record holds the minimum needed to
 * resend an answer (ids, the chosen option id or typed number, versions, a status and a time).
 * It never holds question text, options, correct answers, results, tokens or student data.
 */

export type SyncStatus = 'PENDING' | 'SYNCING' | 'SYNCED' | 'FAILED' | 'DISCARDED';

export interface RecoveryRecord {
  attemptId: string;
  questionId: string;
  answer: RunnerAnswer | null;
  /** The browser's edit counter for this question (grows by one with every change). */
  clientVersion: number;
  /** The server's version of the last confirmed save, when known. */
  serverVersion: number | null;
  syncStatus: SyncStatus;
  /** ISO time of the last local change. */
  updatedAt: string;
}

export interface RecoveryStore {
  /** Resolves true when records survive a reload (IndexedDB), false for the in-memory fallback. */
  isPersistent: () => Promise<boolean>;
  put: (record: RecoveryRecord) => Promise<void>;
  list: (attemptId: string) => Promise<RecoveryRecord[]>;
  remove: (attemptId: string, questionId: string) => Promise<void>;
  /** Unsent records (PENDING, SYNCING, FAILED) become DISCARDED: kept for audit, never sent. */
  discardUnsent: (attemptId: string) => Promise<void>;
  clearAttempt: (attemptId: string) => Promise<void>;
  /** Removes records last changed before `now - maxAgeMs`. */
  purgeOlderThan: (maxAgeMs: number, now?: number) => Promise<void>;
  setLastSyncedAt: (attemptId: string, at: string) => Promise<void>;
  lastSyncedAt: (attemptId: string) => Promise<string | null>;
}

export const RECOVERY_RETENTION_MS = 48 * 60 * 60 * 1000;

const UNSENT: readonly SyncStatus[] = ['PENDING', 'SYNCING', 'FAILED'];
const key = (attemptId: string, questionId: string) => `${attemptId}\u0000${questionId}`;

export class MemoryRecoveryStore implements RecoveryStore {
  private readonly records = new Map<string, RecoveryRecord>();
  private readonly meta = new Map<string, string>();

  isPersistent() {
    return Promise.resolve(false);
  }

  put(record: RecoveryRecord) {
    this.records.set(key(record.attemptId, record.questionId), { ...record });
    return Promise.resolve();
  }

  list(attemptId: string) {
    return Promise.resolve(
      [...this.records.values()]
        .filter((record) => record.attemptId === attemptId)
        .map((record) => ({ ...record })),
    );
  }

  remove(attemptId: string, questionId: string) {
    this.records.delete(key(attemptId, questionId));
    return Promise.resolve();
  }

  discardUnsent(attemptId: string) {
    for (const record of this.records.values()) {
      if (record.attemptId === attemptId && UNSENT.includes(record.syncStatus)) {
        record.syncStatus = 'DISCARDED';
      }
    }
    return Promise.resolve();
  }

  clearAttempt(attemptId: string) {
    for (const [id, record] of this.records) {
      if (record.attemptId === attemptId) this.records.delete(id);
    }
    this.meta.delete(attemptId);
    return Promise.resolve();
  }

  purgeOlderThan(maxAgeMs: number, now = Date.now()) {
    for (const [id, record] of this.records) {
      if (now - Date.parse(record.updatedAt) > maxAgeMs) this.records.delete(id);
    }
    return Promise.resolve();
  }

  setLastSyncedAt(attemptId: string, at: string) {
    this.meta.set(attemptId, at);
    return Promise.resolve();
  }

  lastSyncedAt(attemptId: string) {
    return Promise.resolve(this.meta.get(attemptId) ?? null);
  }
}

const DB_NAME = 'oes-exam-recovery';
const DB_VERSION = 1;
const ANSWERS = 'answers';
const META = 'meta';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('IndexedDB request failed'));
    };
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onabort = () => {
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
    };
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(DB_NAME, DB_VERSION);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      const answers = db.createObjectStore(ANSWERS, { keyPath: ['attemptId', 'questionId'] });
      answers.createIndex('attempt', 'attemptId');
      db.createObjectStore(META, { keyPath: 'attemptId' });
    };
    opening.onsuccess = () => {
      resolve(opening.result);
    };
    opening.onerror = () => {
      reject(opening.error ?? new Error('IndexedDB could not be opened'));
    };
    opening.onblocked = () => {
      reject(new Error('IndexedDB is blocked'));
    };
  });
}

/**
 * IndexedDB with an in-memory fallback: if the database cannot be opened (private mode, blocked
 * storage) or a call fails, the store keeps working in memory and `isPersistent` says false, so
 * the exam screen can tell the student that offline saving is not available.
 */
export class IndexedDbRecoveryStore implements RecoveryStore {
  private readonly fallback = new MemoryRecoveryStore();
  private database: Promise<IDBDatabase | null>;
  private broken = false;

  constructor(factory: IDBFactory) {
    this.database = openDatabase(factory).catch(() => {
      this.broken = true;
      return null;
    });
  }

  async isPersistent() {
    return (await this.database) !== null && !this.broken;
  }

  private async use<T>(
    run: (db: IDBDatabase) => Promise<T>,
    fallback: (store: MemoryRecoveryStore) => Promise<T>,
  ): Promise<T> {
    const db = await this.database;
    if (!db || this.broken) return fallback(this.fallback);
    try {
      return await run(db);
    } catch {
      this.broken = true;
      return fallback(this.fallback);
    }
  }

  put(record: RecoveryRecord) {
    return this.use(
      async (db) => {
        const tx = db.transaction(ANSWERS, 'readwrite');
        tx.objectStore(ANSWERS).put(record);
        await done(tx);
      },
      (store) => store.put(record),
    );
  }

  list(attemptId: string) {
    return this.use(
      async (db) => {
        const store = db.transaction(ANSWERS, 'readonly').objectStore(ANSWERS);
        return (await request(store.index('attempt').getAll(attemptId))) as RecoveryRecord[];
      },
      (store) => store.list(attemptId),
    );
  }

  remove(attemptId: string, questionId: string) {
    return this.use(
      async (db) => {
        const tx = db.transaction(ANSWERS, 'readwrite');
        tx.objectStore(ANSWERS).delete([attemptId, questionId]);
        await done(tx);
      },
      (store) => store.remove(attemptId, questionId),
    );
  }

  discardUnsent(attemptId: string) {
    return this.use(
      async (db) => {
        const tx = db.transaction(ANSWERS, 'readwrite');
        const store = tx.objectStore(ANSWERS);
        const all = (await request(store.index('attempt').getAll(attemptId))) as RecoveryRecord[];
        for (const record of all) {
          if (UNSENT.includes(record.syncStatus)) {
            store.put({ ...record, syncStatus: 'DISCARDED' satisfies SyncStatus });
          }
        }
        await done(tx);
      },
      (store) => store.discardUnsent(attemptId),
    );
  }

  clearAttempt(attemptId: string) {
    return this.use(
      async (db) => {
        const tx = db.transaction([ANSWERS, META], 'readwrite');
        const store = tx.objectStore(ANSWERS);
        const all = (await request(store.index('attempt').getAll(attemptId))) as RecoveryRecord[];
        for (const record of all) store.delete([record.attemptId, record.questionId]);
        tx.objectStore(META).delete(attemptId);
        await done(tx);
      },
      (store) => store.clearAttempt(attemptId),
    );
  }

  purgeOlderThan(maxAgeMs: number, now = Date.now()) {
    return this.use(
      async (db) => {
        const tx = db.transaction([ANSWERS, META], 'readwrite');
        const store = tx.objectStore(ANSWERS);
        const all = (await request(store.getAll())) as RecoveryRecord[];
        for (const record of all) {
          if (now - Date.parse(record.updatedAt) > maxAgeMs) {
            store.delete([record.attemptId, record.questionId]);
          }
        }
        await done(tx);
      },
      (store) => store.purgeOlderThan(maxAgeMs, now),
    );
  }

  setLastSyncedAt(attemptId: string, at: string) {
    return this.use(
      async (db) => {
        const tx = db.transaction(META, 'readwrite');
        tx.objectStore(META).put({ attemptId, lastSyncedAt: at });
        await done(tx);
      },
      (store) => store.setLastSyncedAt(attemptId, at),
    );
  }

  lastSyncedAt(attemptId: string) {
    return this.use(
      async (db) => {
        const row = (await request(
          db.transaction(META, 'readonly').objectStore(META).get(attemptId),
        )) as { lastSyncedAt?: string } | undefined;
        return row?.lastSyncedAt ?? null;
      },
      (store) => store.lastSyncedAt(attemptId),
    );
  }
}

let shared: RecoveryStore | null = null;

/** One store per page: IndexedDB when the browser has it, memory otherwise. */
export function recoveryStore(): RecoveryStore {
  if (shared) return shared;
  const factory = typeof indexedDB === 'undefined' ? undefined : indexedDB;
  shared = factory ? new IndexedDbRecoveryStore(factory) : new MemoryRecoveryStore();
  return shared;
}

/** Test seam: replaces the shared store. */
export function setRecoveryStoreForTests(store: RecoveryStore | null): void {
  shared = store;
}

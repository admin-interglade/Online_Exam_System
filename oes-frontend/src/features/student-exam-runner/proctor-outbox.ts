import {
  PROCTOR_EVENT_TYPES,
  type ProctorBatchResult,
  type ProctorEventInput,
} from '@/types/exam-runner';

/**
 * Proctoring events waiting for the server (docs/proctoring-events-api.md). They are kept in
 * local storage per attempt, so a reload, a crash or a closed tab does not lose them: the runner
 * sends them when it opens again. Every change re-reads the storage first, so two tabs of the same
 * attempt add to one list instead of overwriting each other. Without local storage (private mode,
 * quota) the list lives in memory only.
 *
 * Events go in batches, oldest first. Each event has an id the server stores once, so sending a
 * batch twice (a retry, two tabs) never doubles anything. The server answers every event of a
 * batch (stored, duplicate, dropped or rejected): all of them leave the list.
 */

export const OUTBOX_LIMIT = 200;
export const OUTBOX_BATCH_SIZE = 25;
/** Events older than this are not sent any more (the server takes late ones for 24 hours). */
export const OUTBOX_MAX_AGE_MS = 26 * 60 * 60 * 1000;

const keyOf = (attemptId: string) => `oes.proctor-outbox.v1.${attemptId}`;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What to do with a batch the server refused: keep it for later, or let it go. */
export type FailureAction = 'retry' | 'discard';

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

const TYPES: readonly string[] = PROCTOR_EVENT_TYPES;

function isEvent(value: unknown): value is ProctorEventInput & { eventId: string } {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event.eventType === 'string' &&
    TYPES.includes(event.eventType) &&
    typeof event.eventId === 'string' &&
    typeof event.occurredAt === 'string'
  );
}

export class ProctorOutbox {
  private memory: (ProctorEventInput & { eventId: string })[] = [];
  private flushing = false;
  /** Set once local storage failed: the list is kept in memory from then on. */
  private memoryOnly: boolean;
  private readonly key: string;

  constructor(
    attemptId: string,
    private readonly storage: Storage | null = browserStorage(),
    private readonly now: () => number = Date.now,
    private readonly limit = OUTBOX_LIMIT,
  ) {
    this.key = keyOf(attemptId);
    this.memoryOnly = storage === null;
  }

  get size(): number {
    return this.read().length;
  }

  /** Adds an event (it must have its id); the oldest go first past the limit. */
  add(event: ProctorEventInput & { eventId: string }): void {
    const list = this.read().filter((item) => item.eventId !== event.eventId);
    list.push(event);
    this.write(list.slice(-this.limit));
  }

  /**
   * Sends the waiting events, a batch at a time, until none are left or a batch fails. A failure
   * the caller calls 'retry' (offline, server busy) keeps the batch for the next flush; 'discard'
   * lets it go (the server will never take it). `onResult` sees every answered batch.
   */
  async flush(
    send: (events: ProctorEventInput[]) => Promise<ProctorBatchResult>,
    onFailure: (error: unknown) => FailureAction,
    onResult: (result: ProctorBatchResult) => void = () => undefined,
  ): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (;;) {
        const batch = this.read().slice(0, OUTBOX_BATCH_SIZE);
        if (batch.length === 0) return;
        let result: ProctorBatchResult;
        try {
          result = await send(batch);
        } catch (error) {
          if (onFailure(error) === 'retry') return;
          this.remove(batch.map((event) => event.eventId));
          continue;
        }
        this.remove(batch.map((event) => event.eventId));
        onResult(result);
      }
    } finally {
      this.flushing = false;
    }
  }

  clear(): void {
    this.memory = [];
    try {
      this.storage?.removeItem(this.key);
    } catch {
      // Nothing more to do.
    }
  }

  private remove(ids: readonly string[]): void {
    const gone = new Set(ids);
    this.write(this.read().filter((event) => !gone.has(event.eventId)));
  }

  private read(): (ProctorEventInput & { eventId: string })[] {
    let list = this.memory;
    if (!this.memoryOnly && this.storage) {
      try {
        const raw = this.storage.getItem(this.key);
        const stored: unknown = raw ? JSON.parse(raw) : [];
        list = Array.isArray(stored) ? stored.filter(isEvent) : [];
      } catch {
        this.memoryOnly = true;
      }
    }
    const oldest = this.now() - OUTBOX_MAX_AGE_MS;
    return list.filter((event) => {
      const at = Date.parse(event.occurredAt);
      return Number.isNaN(at) || at >= oldest;
    });
  }

  private write(list: (ProctorEventInput & { eventId: string })[]): void {
    this.memory = list;
    if (this.memoryOnly || !this.storage) return;
    try {
      if (list.length === 0) this.storage.removeItem(this.key);
      else this.storage.setItem(this.key, JSON.stringify(list));
    } catch {
      // Storage full or blocked: the in-memory list holds them for this page from now on.
      this.memoryOnly = true;
    }
  }
}

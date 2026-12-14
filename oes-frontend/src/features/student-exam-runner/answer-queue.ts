import { currentCorrelationId, logger } from '@/services/logger';
import {
  type PaletteStatus,
  type RunnerAnswer,
  type SaveAnswerResult,
  type SyncAnswerInput,
  type SyncResult,
} from '@/types/exam-runner';

import { type RecoveryRecord, type RecoveryStore } from './recovery-store';
import {
  backoffDelayMs,
  isNetworkFailure,
  mapRunnerError,
  type RunnerError,
  staleInfo,
} from './runner-model';

/**
 * The answer queue (docs/exam-recovery-api.md). Every change is written to the recovery store
 * first, then sent. Nothing is dropped: a failed send keeps the answer, and temporary trouble
 * is retried with a growing delay (1 s, 2 s, 4 s … 30 s, with jitter), never in a tight loop.
 * After a reconnect the queue is sent oldest first, many at once, through the bulk endpoint.
 * The server stays the source of truth: a stale write is replaced by the server's answer.
 * Plain TypeScript (no React) so it can be tested with fake timers.
 */

/** SAVING: being sent. WAITING: saved on this device, waiting for the connection or a retry. */
export type SaveState = 'SAVING' | 'WAITING' | 'FAILED';

export interface PendingAnswer {
  answer: RunnerAnswer | null;
  state: SaveState;
  /** Set while FAILED. */
  error: RunnerError | null;
}

export interface AnswerQueueOptions {
  attemptId: string;
  store: RecoveryStore;
  sendOne: (
    questionId: string,
    answer: RunnerAnswer | null,
    clientVersion: number,
  ) => Promise<SaveAnswerResult>;
  sendBatch: (items: SyncAnswerInput[]) => Promise<SyncResult>;
  /** The server confirmed exactly this answer (no newer local change is waiting). */
  onSaved: (
    questionId: string,
    answer: RunnerAnswer | null,
    status: PaletteStatus | null,
    markedForReview: boolean | null,
  ) => void;
  /** A newer answer exists on the server: `undefined` means "unknown, read the attempt again". */
  onStale: (questionId: string, answer: RunnerAnswer | null | undefined) => void;
  /** The attempt is over, the session is gone or taken over: unsent answers were kept, not sent. */
  onFatal: (error: RunnerError) => void;
  /** The pending map changed: re-render. */
  onChange: (pending: ReadonlyMap<string, PendingAnswer>) => void;
  /** The server could (true) or could not (false) be reached by the last request. */
  onReachable?: (reachable: boolean) => void;
  isOnline?: () => boolean;
  random?: () => number;
  batchSize?: number;
  now?: () => number;
}

interface Entry {
  answer: RunnerAnswer | null;
  /** The browser's edit counter for this question at the latest change. */
  version: number;
  /** Order of the latest change across questions: the queue is sent oldest first. */
  seq: number;
  state: SaveState;
  error: RunnerError | null;
  inFlight: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_BATCH = 50;

export class AnswerQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly versions = new Map<string, number>();
  private readonly batchSize: number;
  private seq = 0;
  private failures = 0;
  private stopped = false;
  private draining: Promise<void> | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: AnswerQueueOptions) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH;
  }

  // --- reading ---------------------------------------------------------------------------

  pending(): ReadonlyMap<string, PendingAnswer> {
    const view = new Map<string, PendingAnswer>();
    for (const [questionId, entry] of this.entries) {
      view.set(questionId, { answer: entry.answer, state: entry.state, error: entry.error });
    }
    return view;
  }

  get hasPending(): boolean {
    return this.entries.size > 0;
  }

  get size(): number {
    return this.entries.size;
  }

  // --- versions and recovery ---------------------------------------------------------------

  /** Continue each question's counter from the server's (never go back). */
  seedVersions(questions: readonly { questionId: string; clientVersion: number }[]): void {
    for (const question of questions) {
      this.versions.set(
        question.questionId,
        Math.max(this.versions.get(question.questionId) ?? 0, question.clientVersion),
      );
    }
  }

  /**
   * Brings back what an earlier page load (or a crash) left unsent. A local change is kept only
   * when it is newer than what the server holds; otherwise the server wins and the record is
   * marked as synced. Returns how many answers are waiting again.
   */
  hydrate(records: readonly RecoveryRecord[], serverVersions: ReadonlyMap<string, number>): number {
    let restored = 0;
    for (const record of [...records].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
      if (record.syncStatus === 'SYNCED' || record.syncStatus === 'DISCARDED') {
        this.versions.set(
          record.questionId,
          Math.max(this.versions.get(record.questionId) ?? 0, record.clientVersion),
        );
        continue;
      }
      const server = serverVersions.get(record.questionId) ?? 0;
      this.versions.set(
        record.questionId,
        Math.max(this.versions.get(record.questionId) ?? 0, record.clientVersion, server),
      );
      if (record.clientVersion > server && !this.entries.has(record.questionId)) {
        this.seq += 1;
        this.entries.set(record.questionId, {
          answer: record.answer,
          version: record.clientVersion,
          seq: this.seq,
          state: 'WAITING',
          error: null,
          inFlight: false,
          timer: null,
        });
        restored += 1;
      } else if (!this.entries.has(record.questionId)) {
        void this.options.store.put({ ...record, syncStatus: 'SYNCED' });
      }
    }
    if (restored > 0) this.options.onChange(this.pending());
    return restored;
  }

  // --- saving ------------------------------------------------------------------------------

  /** Records the new value on this device at once and sends it after `delayMs` (0 = now). */
  save(questionId: string, answer: RunnerAnswer | null, delayMs = 0): void {
    if (this.isStopped()) return;
    const version = (this.versions.get(questionId) ?? 0) + 1;
    this.versions.set(questionId, version);
    this.seq += 1;
    const existing = this.entries.get(questionId);
    const entry: Entry = existing ?? {
      answer,
      version,
      seq: this.seq,
      state: 'SAVING',
      error: null,
      inFlight: false,
      timer: null,
    };
    entry.answer = answer;
    entry.version = version;
    entry.seq = this.seq;
    entry.error = null;
    this.entries.set(questionId, entry);
    void this.persist(questionId, entry, 'PENDING');
    if (this.offline()) {
      this.hold(entry);
    } else {
      entry.state = 'SAVING';
      this.schedule(questionId, entry, delayMs);
    }
    this.options.onChange(this.pending());
  }

  /** The connection state changed (browser online/offline events or a reachability result). */
  setOnline(online: boolean): void {
    if (this.isStopped()) return;
    if (!online) {
      for (const entry of this.entries.values()) {
        if (!entry.inFlight && entry.state !== 'FAILED') this.hold(entry);
      }
      this.options.onChange(this.pending());
      return;
    }
    this.failures = 0;
    void this.drain();
  }

  /** The student pressed Retry (or the connection is back): send everything now. */
  retryAll(): void {
    if (this.isStopped()) return;
    this.failures = 0;
    for (const entry of this.entries.values()) {
      if (entry.state === 'FAILED') {
        entry.state = 'WAITING';
        entry.error = null;
      }
    }
    void this.drain();
  }

  retry(questionId: string): void {
    const entry = this.entries.get(questionId);
    if (!entry || entry.inFlight || this.isStopped()) return;
    entry.state = 'WAITING';
    entry.error = null;
    void this.drain();
  }

  /**
   * Sends everything now and resolves true when nothing is left unsent, false if something
   * still waits or failed (it stays on this device). Used before the final submit.
   */
  async flush(): Promise<boolean> {
    for (let round = 0; round < 3 && this.entries.size > 0 && !this.isStopped(); round += 1) {
      this.clearBackoff();
      for (const entry of this.entries.values()) {
        if (entry.state === 'FAILED' && entry.error?.kind === 'transient') entry.state = 'WAITING';
      }
      await this.drain();
      if ([...this.entries.values()].every((entry) => entry.state === 'FAILED')) break;
    }
    return this.entries.size === 0;
  }

  /** The attempt is over or taken over: unsent answers are kept for audit but never sent. */
  async discardUnsent(): Promise<void> {
    this.stop();
    this.entries.clear();
    this.options.onChange(this.pending());
    await this.options.store.discardUnsent(this.options.attemptId);
  }

  /** The window took the session back: sending may start again (the unsent were discarded). */
  reopen(): void {
    this.stopped = false;
    this.failures = 0;
  }

  /** Stops all timers. Unsent answers stay in the store. */
  dispose(): void {
    this.stop();
    this.entries.clear();
  }

  // --- internals ---------------------------------------------------------------------------

  private stop() {
    this.stopped = true;
    this.clearBackoff();
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private offline(): boolean {
    return this.options.isOnline ? !this.options.isOnline() : false;
  }

  private hold(entry: Entry) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.state = 'WAITING';
  }

  private clearBackoff() {
    if (this.backoffTimer) clearTimeout(this.backoffTimer);
    this.backoffTimer = null;
  }

  private persist(
    questionId: string,
    entry: Entry,
    syncStatus: RecoveryRecord['syncStatus'],
    serverVersion: number | null = null,
  ): Promise<void> {
    return this.options.store
      .put({
        attemptId: this.options.attemptId,
        questionId,
        answer: entry.answer,
        clientVersion: entry.version,
        serverVersion,
        syncStatus,
        updatedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
      })
      .catch(() => undefined);
  }

  private schedule(questionId: string, entry: Entry, delayMs: number) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.runOne(questionId, entry);
    }, delayMs);
  }

  private scheduleBackoff() {
    if (this.backoffTimer || this.isStopped()) return;
    this.backoffTimer = setTimeout(
      () => {
        this.backoffTimer = null;
        void this.drain();
      },
      backoffDelayMs(Math.max(1, this.failures), this.options.random),
    );
  }

  private reachable(value: boolean) {
    this.options.onReachable?.(value);
  }

  /** A save the server confirmed: drop it from the queue unless a newer change is waiting. */
  private confirmed(
    questionId: string,
    entry: Entry,
    sent: { version: number; answer: RunnerAnswer | null },
    serverVersion: number | null,
    status: PaletteStatus | null,
    markedForReview: boolean | null,
  ) {
    this.failures = 0;
    this.reachable(true);
    if (entry.version === sent.version) {
      this.entries.delete(questionId);
      void this.options.store
        .put({
          attemptId: this.options.attemptId,
          questionId,
          answer: sent.answer,
          clientVersion: sent.version,
          serverVersion,
          syncStatus: 'SYNCED',
          updatedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
        })
        .catch(() => undefined);
      void this.options.store
        .setLastSyncedAt(
          this.options.attemptId,
          new Date((this.options.now ?? Date.now)()).toISOString(),
        )
        .catch(() => undefined);
      this.options.onSaved(questionId, sent.answer, status, markedForReview);
    } else {
      // A newer change arrived while this one was in flight: send that one now.
      entry.state = 'SAVING';
      this.schedule(questionId, entry, 0);
    }
  }

  /** The server holds a newer answer: it wins, unless a newer local change is waiting. */
  private stale(
    questionId: string,
    entry: Entry,
    sentVersion: number,
    info: ReturnType<typeof staleInfo>,
  ) {
    this.reachable(true);
    const floor = info.clientVersion ?? sentVersion;
    this.versions.set(questionId, Math.max(this.versions.get(questionId) ?? 0, floor));
    if (entry.version !== sentVersion && entry.version > floor) {
      entry.state = 'SAVING';
      this.schedule(questionId, entry, 0);
      return;
    }
    this.entries.delete(questionId);
    void this.options.store
      .put({
        attemptId: this.options.attemptId,
        questionId,
        answer: info.hasAnswer ? info.answer : entry.answer,
        clientVersion: Math.max(entry.version, floor),
        serverVersion: info.serverVersion,
        syncStatus: 'SYNCED',
        updatedAt: new Date((this.options.now ?? Date.now)()).toISOString(),
      })
      .catch(() => undefined);
    this.options.onStale(questionId, info.hasAnswer ? info.answer : undefined);
  }

  private refused(entry: Entry, sentVersion: number, error: RunnerError) {
    if (entry.version !== sentVersion) {
      entry.state = 'SAVING';
      return false;
    }
    entry.state = 'FAILED';
    entry.error = error;
    logger.error('Answer was refused by the server', {
      operation: 'exam.answer.save',
      attemptId: this.options.attemptId,
      correlationId: currentCorrelationId(`attempt:${this.options.attemptId}`),
      errorCode: error.kind,
    });
    return true;
  }

  /** The request never got an answer: keep everything and try again later. */
  private lostConnection(entries: Entry[], network: boolean) {
    this.failures += 1;
    logger.warn('Answer synchronization failed; answers kept for retry', {
      operation: 'exam.answers.sync',
      attemptId: this.options.attemptId,
      correlationId: currentCorrelationId(`attempt:${this.options.attemptId}`),
      errorCode: network ? 'network' : 'transient',
      details: { answers: entries.length, consecutiveFailures: this.failures },
    });
    for (const entry of entries) entry.state = 'WAITING';
    if (network) this.reachable(false);
    this.scheduleBackoff();
  }

  /** True when the error ends the queue's work (and it told the screen). */
  private fatal(error: unknown): boolean {
    const mapped = mapRunnerError(error);
    if (
      mapped.kind === 'finished' ||
      mapped.kind === 'signedOut' ||
      mapped.kind === 'missing' ||
      mapped.kind === 'sessionReplaced' ||
      mapped.kind === 'resumeBlocked'
    ) {
      this.reachable(true);
      this.stop();
      this.options.onFatal(mapped);
      return true;
    }
    return false;
  }

  private async runOne(questionId: string, entry: Entry): Promise<void> {
    if (this.isStopped() || entry.inFlight || this.entries.get(questionId) !== entry) return;
    entry.inFlight = true;
    entry.state = 'SAVING';
    const sent = { version: entry.version, answer: entry.answer };
    try {
      const result = await this.options.sendOne(questionId, sent.answer, sent.version);
      entry.inFlight = false;
      if (this.isStopped()) return;
      this.confirmed(
        questionId,
        entry,
        sent,
        result.serverVersion,
        result.status,
        result.markedForReview,
      );
    } catch (error) {
      entry.inFlight = false;
      if (this.isStopped()) return;
      this.afterError(questionId, entry, sent.version, error);
    }
    this.options.onChange(this.pending());
  }

  private afterError(questionId: string, entry: Entry, sentVersion: number, error: unknown) {
    if (this.fatal(error)) return;
    const mapped = mapRunnerError(error);
    if (mapped.kind === 'stale') {
      this.stale(questionId, entry, sentVersion, staleInfo(error));
    } else if (mapped.kind === 'transient') {
      this.lostConnection([entry], isNetworkFailure(error));
    } else if (!this.refused(entry, sentVersion, mapped)) {
      this.schedule(questionId, entry, 0);
    }
  }

  /** Sends what is waiting: one answer alone through PUT, several through the bulk endpoint. */
  drain(): Promise<void> {
    if (this.draining) return this.draining;
    this.draining = this.drainNow().finally(() => {
      this.draining = null;
      if (!this.isStopped()) this.options.onChange(this.pending());
    });
    return this.draining;
  }

  private async drainNow(): Promise<void> {
    if (this.isStopped()) return;
    this.clearBackoff();
    const waiting = [...this.entries.entries()]
      .filter(([, entry]) => !entry.inFlight && entry.state !== 'FAILED')
      .sort((a, b) => a[1].seq - b[1].seq);
    for (const [, entry] of waiting) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
    }
    for (let start = 0; start < waiting.length; start += this.batchSize) {
      const chunk = waiting.slice(start, start + this.batchSize);
      const ok = await this.sendChunk(chunk);
      if (!ok || this.isStopped()) return;
    }
  }

  /** False when sending must stop (no connection, or the attempt is over). */
  private async sendChunk(chunk: [string, Entry][]): Promise<boolean> {
    const live = chunk.filter(([id, entry]) => this.entries.get(id) === entry && !entry.inFlight);
    if (live.length === 0) return true;
    if (live.length === 1) {
      const [questionId, entry] = live[0] as [string, Entry];
      await this.runOne(questionId, entry);
      return this.failures === 0 && !this.isStopped();
    }
    const sent = live.map(([questionId, entry]) => ({
      questionId,
      entry,
      version: entry.version,
      answer: entry.answer,
    }));
    for (const item of sent) {
      item.entry.inFlight = true;
      item.entry.state = 'SAVING';
    }
    this.options.onChange(this.pending());
    try {
      const result = await this.options.sendBatch(
        sent.map((item) => ({
          questionId: item.questionId,
          answer: item.answer,
          clientVersion: item.version,
          clientTimestamp: new Date((this.options.now ?? Date.now)()).toISOString(),
        })),
      );
      for (const item of sent) item.entry.inFlight = false;
      if (this.isStopped()) return false;
      this.applyBatch(sent, result);
      return true;
    } catch (error) {
      for (const item of sent) item.entry.inFlight = false;
      if (this.isStopped()) return false;
      if (this.fatal(error)) return false;
      const mapped = mapRunnerError(error);
      if (mapped.kind === 'transient') {
        this.lostConnection(
          sent.map((item) => item.entry),
          isNetworkFailure(error),
        );
      } else {
        for (const item of sent) this.refused(item.entry, item.version, mapped);
      }
      return false;
    }
  }

  private applyBatch(
    sent: { questionId: string; entry: Entry; version: number; answer: RunnerAnswer | null }[],
    result: SyncResult,
  ) {
    const synced = new Map(result.synced.map((item) => [item.questionId, item]));
    const failed = new Map(result.failed.map((item) => [item.questionId, item]));
    for (const item of sent) {
      const ok = synced.get(item.questionId);
      const bad = failed.get(item.questionId);
      if (ok) {
        this.confirmed(
          item.questionId,
          item.entry,
          { version: item.version, answer: item.answer },
          ok.serverVersion,
          ok.answerStatus,
          null,
        );
      } else if (bad?.code === 'STALE_ANSWER_VERSION') {
        this.stale(item.questionId, item.entry, item.version, {
          serverVersion: bad.serverVersion,
          clientVersion: bad.clientVersion,
          answer: bad.answer,
          hasAnswer: bad.hasServerAnswer,
        });
      } else if (bad) {
        // A refusal for this answer alone (invalid, not in this attempt, section closed).
        this.refused(item.entry, item.version, {
          kind: bad.code === 'SECTION_ACCESS_DENIED' ? 'denied' : 'invalid',
          code: bad.code,
          message:
            bad.code === 'SECTION_ACCESS_DENIED'
              ? 'You cannot answer in that section right now.'
              : 'That answer was not accepted.',
        });
        if (item.entry.state === 'SAVING') this.schedule(item.questionId, item.entry, 0);
      } else {
        // The server said nothing about it: keep it and ask again later.
        item.entry.state = 'WAITING';
        this.failures += 1;
        this.scheduleBackoff();
      }
    }
  }
}

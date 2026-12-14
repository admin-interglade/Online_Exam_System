import { type DetectionType, type SnapshotUpload } from '@/types/exam-monitoring';

/** Pure rules of webcam and audio monitoring in the browser (docs/exam-monitoring-api.md). */

export type UploadQuality = 'NORMAL' | 'REDUCED' | 'MINIMAL';

export interface NetworkHints {
  /** `navigator.connection.effectiveType` where the browser has it (Chromium). */
  effectiveType?: string;
  saveData?: boolean;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * How big, how good and how often snapshots are on this connection: the browser's hints where it
 * gives them, and everywhere how long the last upload took and whether uploads keep failing.
 */
export function uploadProfile(
  hints: NetworkHints,
  history: { lastUploadMs: number | null; failures: number },
  base: { maxWidth: number; quality: number },
): { quality: UploadQuality; maxWidth: number; imageQuality: number; intervalFactor: number } {
  const slow =
    hints.saveData === true ||
    hints.effectiveType === 'slow-2g' ||
    hints.effectiveType === '2g' ||
    (history.lastUploadMs ?? 0) > 8_000 ||
    history.failures >= 2;
  if (slow) {
    return {
      quality: 'MINIMAL',
      maxWidth: Math.min(base.maxWidth, 320),
      imageQuality: round2(Math.max(0.4, base.quality - 0.3)),
      intervalFactor: 2,
    };
  }
  if (hints.effectiveType === '3g' || (history.lastUploadMs ?? 0) > 3_000) {
    return {
      quality: 'REDUCED',
      maxWidth: Math.min(base.maxWidth, 480),
      imageQuality: round2(Math.max(0.45, base.quality - 0.15)),
      intervalFactor: 1.5,
    };
  }
  return {
    quality: 'NORMAL',
    maxWidth: base.maxWidth,
    imageQuality: base.quality,
    intervalFactor: 1,
  };
}

/** Wait before the n-th retry (1, 2, …): 2 s doubling, at most a minute. */
export function retryDelayMs(retry: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, retry - 1));
}

interface QueuedSnapshot {
  upload: SnapshotUpload;
  retries: number;
  dueAt: number;
}

/**
 * Snapshots waiting to be uploaded, oldest first. Small on purpose (images use memory): when it
 * is full the oldest periodic snapshot gives way; violation snapshots are kept over periodic ones.
 * A retried snapshot keeps its id, so the server stores it once.
 */
export class SnapshotQueue {
  private readonly items: QueuedSnapshot[] = [];

  constructor(private readonly capacity = 4) {}

  get size(): number {
    return this.items.length;
  }

  add(upload: SnapshotUpload, now: number): void {
    if (this.items.length >= this.capacity) {
      const periodic = this.items.findIndex((item) => item.upload.trigger === 'PERIODIC');
      if (periodic >= 0) this.items.splice(periodic, 1);
      else if (upload.trigger === 'PERIODIC') return;
      else this.items.shift();
    }
    this.items.push({ upload, retries: 0, dueAt: now });
  }

  /** The next snapshot to send, or when the first one is due. */
  next(now: number): { upload: SnapshotUpload } | { waitMs: number } | null {
    const head = this.items[0];
    if (!head) return null;
    return head.dueAt <= now ? { upload: head.upload } : { waitMs: head.dueAt - now };
  }

  /** Sent, or refused for good: it leaves the queue. */
  remove(snapshotId: string): void {
    const index = this.items.findIndex((item) => item.upload.snapshotId === snapshotId);
    if (index >= 0) this.items.splice(index, 1);
  }

  /** A transient failure: try again later with the same id. */
  retryLater(snapshotId: string, now: number): void {
    const item = this.items.find((entry) => entry.upload.snapshotId === snapshotId);
    if (!item) return;
    item.retries += 1;
    item.dueAt = now + retryDelayMs(item.retries);
  }

  /** Back online: try now rather than at the backed-off time. */
  dueNow(now: number): void {
    for (const item of this.items) item.dueAt = Math.min(item.dueAt, now);
  }

  clear(): void {
    this.items.length = 0;
  }
}

/**
 * Sustained talking or noise from microphone levels (0 to 1, RMS). Sound above `threshold` for
 * `sustainMs` (pauses shorter than `gapMs` do not break it) is one episode; after reporting one,
 * nothing is reported for `cooldownMs`. Only levels are used: no sound is recorded or sent.
 */
export class SustainedSoundDetector {
  private startedAt: number | null = null;
  private lastLoudAt = 0;
  private peak = 0;
  private quietUntil = 0;

  constructor(
    private readonly sustainMs: number,
    private readonly threshold = 0.06,
    private readonly gapMs = 800,
    private readonly cooldownMs = 30_000,
  ) {}

  feed(level: number, now: number): { durationSeconds: number; peakLevel: number } | null {
    if (level >= this.threshold) {
      if (this.startedAt === null) {
        this.startedAt = now;
        this.peak = 0;
      }
      this.lastLoudAt = now;
      this.peak = Math.max(this.peak, level);
    } else if (this.startedAt !== null && now - this.lastLoudAt > this.gapMs) {
      this.startedAt = null;
    }
    if (this.startedAt === null || now - this.startedAt < this.sustainMs || now < this.quietUntil) {
      return null;
    }
    const episode = {
      durationSeconds: Math.round((now - this.startedAt) / 1000),
      peakLevel: Math.round(Math.min(1, this.peak) * 100),
    };
    this.startedAt = null;
    this.quietUntil = now + this.cooldownMs;
    return episode;
  }
}

const DETECTION_MESSAGES: Record<DetectionType, string> = {
  NO_FACE: 'Your face is not visible. Stay in front of the camera.',
  MULTIPLE_FACES: 'More than one face is visible. Only you should be in view of the camera.',
  FACE_TURNED_AWAY: 'Please face the screen.',
  FACE_MISMATCH:
    'Your face could not be matched with your verified photo. This has been sent for review.',
};

/** What the student is told about a snapshot, most important first. */
export function detectionMessages(types: readonly DetectionType[]): string[] {
  const order: DetectionType[] = ['MULTIPLE_FACES', 'NO_FACE', 'FACE_MISMATCH', 'FACE_TURNED_AWAY'];
  return order.filter((type) => types.includes(type)).map((type) => DETECTION_MESSAGES[type]);
}

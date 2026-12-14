import {
  type MonitoringConfig,
  type SnapshotResult,
  type SnapshotTrigger,
  type SnapshotUpload,
} from '@/types/exam-monitoring';
import { type ProctorEventInput } from '@/types/exam-runner';

import { newEventId } from '../proctor-monitor';
import {
  type CameraHandle,
  DeviceError,
  type DeviceProblem,
  type MicrophoneHandle,
} from './devices';
import {
  type NetworkHints,
  SnapshotQueue,
  SustainedSoundDetector,
  uploadProfile,
  type UploadQuality,
} from './monitoring-rules';

export type CameraState = 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'lost';
export type AudioState = 'off' | 'starting' | 'on' | 'declined' | 'unavailable';

export interface MonitorStatus {
  camera: CameraState;
  cameraProblem: DeviceProblem | null;
  audio: AudioState;
  /** Snapshots waiting to be uploaded. */
  pending: number;
  lastUploadedAt: number | null;
  /** Uploads keep failing (they are retried; the exam goes on). */
  uploadTrouble: boolean;
  quality: UploadQuality;
}

export interface MonitorDeps {
  config: MonitoringConfig;
  openCamera: () => Promise<CameraHandle>;
  openMicrophone: () => Promise<MicrophoneHandle>;
  upload: (snapshot: SnapshotUpload) => Promise<SnapshotResult>;
  /** Reports a proctoring event through the page's event buffer (it warns and retries). */
  report: (type: ProctorEventInput['eventType'], metadata?: ProctorEventInput['metadata']) => void;
  /** A failure worth retrying with the same snapshot id (network, timeout, server busy). */
  isRetriable: (error: unknown) => boolean;
  /** The attempt is over or no longer this window's: stop monitoring. */
  isFinal: (error: unknown) => boolean;
  network: () => NetworkHints & { online: boolean };
  onStatus: (status: MonitorStatus) => void;
  onResult: (result: SnapshotResult) => void;
  now?: () => number;
}

/** An immediate snapshot after a violation waits at least this long after the previous one. */
const VIOLATION_GAP_MS = 10_000;

/** The browser's id of one snapshot, reused by every retry of its upload. */
const newSnapshotId = (): string => newEventId().replace(/^pe-/, 'ws-');
/** How often the browser's own face detector (where it exists) looks. */
const ON_DEVICE_CHECK_MS = 5_000;
const AUDIO_SAMPLE_MS = 250;

/**
 * Webcam and audio monitoring of one running attempt. Takes a snapshot every configured
 * interval (longer on slow connections) and right after a violation, queues it and uploads it in
 * the background with retries under the same id. Camera loss or refusal is reported and never
 * stops the exam. Where the browser has a face detector, a change to no face or several faces
 * triggers an immediate snapshot; the server's analysis decides what it shows.
 */
export class WebcamMonitor {
  private readonly queue = new SnapshotQueue();
  private camera: CameraHandle | null = null;
  private microphone: MicrophoneHandle | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private intervals: ReturnType<typeof setInterval>[] = [];
  private pumpTimer: ReturnType<typeof setTimeout> | undefined;
  private uploading = false;
  private running = false;
  private lastUploadMs: number | null = null;
  private failures = 0;
  private lastViolationCaptureAt = -Infinity;
  private lastFaceCount: number | null = null;
  private status: MonitorStatus = {
    camera: 'off',
    cameraProblem: null,
    audio: 'off',
    pending: 0,
    lastUploadedAt: null,
    uploadTrouble: false,
    quality: 'NORMAL',
  };

  constructor(private readonly deps: MonitorDeps) {}

  /** The camera stream while it runs, for the student's own preview. */
  get stream(): MediaStream | null {
    return this.camera?.stream ?? null;
  }

  /** Read again after every await: `stop()` may have run meanwhile. */
  private stopped(): boolean {
    return !this.running;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private update(patch: Partial<MonitorStatus>): void {
    this.status = { ...this.status, ...patch, pending: this.queue.size };
    this.deps.onStatus(this.status);
  }

  private profile() {
    return uploadProfile(
      this.deps.network(),
      { lastUploadMs: this.lastUploadMs, failures: this.failures },
      { maxWidth: this.deps.config.maxImageWidth, quality: this.deps.config.imageQuality },
    );
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.startCamera();
    if (this.deps.config.audio.mode === 'OPTIONAL') void this.startAudio();
  }

  stop(): void {
    this.running = false;
    for (const timer of this.timers) clearTimeout(timer);
    for (const interval of this.intervals) clearInterval(interval);
    clearTimeout(this.pumpTimer);
    this.timers = [];
    this.intervals = [];
    this.camera?.stop();
    this.camera = null;
    this.microphone?.stop();
    this.microphone = null;
    this.queue.clear();
  }

  /** The student asked to try the camera again (after a refusal or a lost camera). */
  retryCamera(): void {
    if (!this.running || this.status.camera === 'on' || this.status.camera === 'starting') return;
    void this.startCamera();
  }

  /** Back online: send what waits now. */
  online(): void {
    this.queue.dueNow(this.now());
    this.pump();
  }

  /** A snapshot right now (after a violation the page saw), at most one per 10 seconds. */
  captureNow(triggerEvent: string, clientFaceCount?: number): string | null {
    const now = this.now();
    if (!this.running || !this.camera) return null;
    if (now - this.lastViolationCaptureAt < VIOLATION_GAP_MS) return null;
    this.lastViolationCaptureAt = now;
    const snapshotId = newSnapshotId();
    void this.capture('VIOLATION', triggerEvent, clientFaceCount, snapshotId);
    return snapshotId;
  }

  private async startCamera(): Promise<void> {
    this.update({ camera: 'starting', cameraProblem: null });
    let camera: CameraHandle;
    try {
      camera = await this.deps.openCamera();
    } catch (error) {
      if (this.stopped()) return;
      const problem = error instanceof DeviceError ? error.problem : 'UNKNOWN';
      this.update({
        camera: problem === 'DENIED' ? 'denied' : 'unavailable',
        cameraProblem: problem,
      });
      this.deps.report('CAMERA_DENIED', { reason: problem });
      return;
    }
    if (this.stopped()) {
      camera.stop();
      return;
    }
    this.camera = camera;
    this.lastFaceCount = null;
    camera.onEnded(() => {
      if (this.camera !== camera) return;
      this.camera = null;
      this.update({ camera: 'lost', cameraProblem: null });
      this.deps.report('CAMERA_LOST');
    });
    this.update({ camera: 'on' });
    // The first snapshot shortly after the camera starts (frames need a moment), then the cycle.
    this.timers.push(setTimeout(() => void this.periodic(), 2_000));
    if (camera.hasFaceDetector) {
      this.intervals.push(setInterval(() => void this.checkOnDevice(camera), ON_DEVICE_CHECK_MS));
    }
  }

  private async periodic(): Promise<void> {
    if (!this.running) return;
    await this.capture('PERIODIC');
    if (this.stopped()) return;
    const delay = this.deps.config.snapshotIntervalSeconds * 1000 * this.profile().intervalFactor;
    // A little jitter, so snapshot times cannot be predicted to the second.
    const jitter = delay * 0.1 * (Math.random() * 2 - 1);
    this.timers.push(setTimeout(() => void this.periodic(), Math.round(delay + jitter)));
  }

  private async checkOnDevice(camera: CameraHandle): Promise<void> {
    if (!this.running || this.camera !== camera) return;
    const faces = await camera.countFaces();
    if (faces === null) return;
    const previous = this.lastFaceCount;
    this.lastFaceCount = faces;
    if (faces !== 1 && previous !== faces) {
      this.captureNow(faces === 0 ? 'NO_FACE' : 'MULTIPLE_FACES', faces);
    }
  }

  private async capture(
    trigger: SnapshotTrigger,
    triggerEvent?: string,
    clientFaceCount?: number,
    snapshotId: string = newSnapshotId(),
  ): Promise<void> {
    const camera = this.camera;
    if (!this.running || !camera) return;
    const profile = this.profile();
    let data: string;
    try {
      data = await camera.grab({ maxWidth: profile.maxWidth, quality: profile.imageQuality });
    } catch {
      return; // No frame yet (or a hiccup): the next cycle tries again.
    }
    if (this.stopped()) return;
    this.queue.add(
      {
        snapshotId,
        capturedAt: new Date(this.now()).toISOString(),
        trigger,
        ...(triggerEvent ? { triggerEvent } : {}),
        contentType: 'image/jpeg',
        data,
        ...(clientFaceCount !== undefined
          ? { clientDetections: { detector: 'FACE_DETECTOR' as const, faceCount: clientFaceCount } }
          : {}),
      },
      this.now(),
    );
    this.update({ quality: profile.quality });
    this.pump();
  }

  /** Sends the queue one snapshot at a time, in the background. */
  private pump(): void {
    if (!this.running || this.uploading) return;
    clearTimeout(this.pumpTimer);
    if (!this.deps.network().online) return; // `online()` resumes.
    const next = this.queue.next(this.now());
    if (!next) return;
    if ('waitMs' in next) {
      this.pumpTimer = setTimeout(() => {
        this.pump();
      }, next.waitMs);
      return;
    }
    this.uploading = true;
    const startedAt = this.now();
    const { upload } = next;
    this.deps
      .upload(upload)
      .then((result) => {
        this.queue.remove(upload.snapshotId);
        this.lastUploadMs = this.now() - startedAt;
        this.failures = 0;
        this.update({ lastUploadedAt: this.now(), uploadTrouble: false });
        this.deps.onResult(result);
      })
      .catch((error: unknown) => {
        if (this.deps.isFinal(error)) {
          this.stop();
          return;
        }
        if (this.deps.isRetriable(error)) {
          this.failures += 1;
          this.queue.retryLater(upload.snapshotId, this.now());
        } else {
          this.queue.remove(upload.snapshotId);
        }
        this.update({ uploadTrouble: this.failures >= 2 });
      })
      .finally(() => {
        this.uploading = false;
        this.pump();
      });
  }

  private async startAudio(): Promise<void> {
    this.update({ audio: 'starting' });
    let microphone: MicrophoneHandle;
    try {
      microphone = await this.deps.openMicrophone();
    } catch (error) {
      if (this.stopped()) return;
      // Audio monitoring is optional: declining has no consequence and is not reported.
      const declined = error instanceof DeviceError && error.problem === 'DENIED';
      this.update({ audio: declined ? 'declined' : 'unavailable' });
      return;
    }
    if (this.stopped()) {
      microphone.stop();
      return;
    }
    this.microphone = microphone;
    this.update({ audio: 'on' });
    const detector = new SustainedSoundDetector(this.deps.config.audio.sustainSeconds * 1000);
    this.intervals.push(
      setInterval(() => {
        const episode = detector.feed(microphone.level(), this.now());
        if (episode) {
          this.deps.report('AUDIO_ACTIVITY', {
            durationSeconds: episode.durationSeconds,
            peakLevel: episode.peakLevel,
          });
        }
      }, AUDIO_SAMPLE_MS),
    );
  }
}

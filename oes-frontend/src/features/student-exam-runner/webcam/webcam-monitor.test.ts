import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import {
  type MonitoringConfig,
  type SnapshotResult,
  type SnapshotUpload,
} from '@/types/exam-monitoring';

import { type CameraHandle, DeviceError, type MicrophoneHandle } from './devices';
import { type MonitorDeps, type MonitorStatus, WebcamMonitor } from './webcam-monitor';

const CONFIG: MonitoringConfig = {
  enabled: true,
  snapshotIntervalSeconds: 30,
  maxImageWidth: 640,
  imageQuality: 0.7,
  audio: { mode: 'OFF', sustainSeconds: 8 },
};

const ok = (snapshot: SnapshotUpload): SnapshotResult => ({
  snapshotId: snapshot.snapshotId,
  recorded: true,
  duplicate: false,
  analysisStatus: 'ANALYZED',
  detections: [],
  violationCount: 0,
  attemptStatus: null,
});

function fakeCamera(options: { faces?: () => number | null } = {}) {
  let ended: (() => void) | undefined;
  const stopSpy = vi.fn();
  const grabSpy = vi.fn((_options: unknown) => Promise.resolve('AAAA'));
  const handle: CameraHandle & {
    end: () => void;
    grabSpy: typeof grabSpy;
    stopSpy: ReturnType<typeof vi.fn>;
  } = {
    stream: {} as MediaStream,
    hasFaceDetector: options.faces !== undefined,
    grab: (options) => grabSpy(options),
    grabSpy,
    countFaces: () => Promise.resolve(options.faces ? options.faces() : null),
    onEnded: (listener) => {
      ended = listener;
    },
    stop: () => {
      stopSpy();
    },
    stopSpy,
    end: () => ended?.(),
  };
  return handle;
}

function setup(overrides: Partial<MonitorDeps> = {}) {
  const statuses: MonitorStatus[] = [];
  const uploads: SnapshotUpload[] = [];
  const reports: [string, unknown][] = [];
  let online = true;
  const camera = fakeCamera();
  const deps: MonitorDeps = {
    config: CONFIG,
    openCamera: () => Promise.resolve(camera),
    openMicrophone: () => Promise.reject(new DeviceError('DENIED')),
    upload: (snapshot) => {
      uploads.push(snapshot);
      return Promise.resolve(ok(snapshot));
    },
    report: (type, metadata) => reports.push([type, metadata]),
    isRetriable: (error) => error instanceof ApiError && error.kind === 'network',
    isFinal: (error) => error instanceof ApiError && error.code === 'ATTEMPT_NOT_ACTIVE',
    network: () => ({ online }),
    onStatus: (status) => statuses.push(status),
    onResult: vi.fn(),
    now: () => Date.now(),
    ...overrides,
  };
  const monitor = new WebcamMonitor(deps);
  return {
    monitor,
    deps,
    camera,
    statuses,
    uploads,
    reports,
    last: () => statuses[statuses.length - 1],
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the webcam monitor', () => {
  it('takes a snapshot shortly after start and then every interval, uploading in the background', async () => {
    const t = setup();
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last()?.camera).toBe('on');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.uploads).toHaveLength(1);
    expect(t.uploads[0]).toMatchObject({ trigger: 'PERIODIC', contentType: 'image/jpeg' });
    expect(t.uploads[0]?.snapshotId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.uploads).toHaveLength(2);
    expect(t.camera.grabSpy).toHaveBeenLastCalledWith({ maxWidth: 640, quality: 0.7 });
    t.monitor.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.uploads).toHaveLength(2);
    expect(t.camera.stopSpy).toHaveBeenCalled();
  });

  it('takes a snapshot right after a violation, at most one per 10 seconds', async () => {
    const t = setup();
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    t.monitor.captureNow('TAB_SWITCH');
    t.monitor.captureNow('COPY_PASTE');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.uploads.map((u) => [u.trigger, u.triggerEvent])).toEqual([
      ['VIOLATION', 'TAB_SWITCH'],
    ]);
    await vi.advanceTimersByTimeAsync(10_000);
    t.monitor.captureNow('COPY_PASTE');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.uploads.filter((u) => u.trigger === 'VIOLATION')).toHaveLength(2);
    t.monitor.stop();
  });

  it('retries a failed upload with the same id and says so, without stopping', async () => {
    let fail = 2;
    const sent: string[] = [];
    const t = setup({
      upload: (snapshot) => {
        sent.push(snapshot.snapshotId);
        if (fail > 0) {
          fail -= 1;
          return Promise.reject(new ApiError('network'));
        }
        return Promise.resolve(ok(snapshot));
      },
    });
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(2_000); // first retry after 2 s
    expect(t.last()?.uploadTrouble).toBe(true);
    expect(t.last()?.quality).toBe('NORMAL');
    await vi.advanceTimersByTimeAsync(4_000); // second retry after 4 s
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(1);
    expect(t.last()).toMatchObject({ uploadTrouble: false, pending: 0 });
    t.monitor.stop();
  });

  it('waits while offline and sends when the connection is back', async () => {
    const t = setup();
    t.setOnline(false);
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.uploads).toHaveLength(0);
    expect(t.last()?.pending).toBe(1);
    t.setOnline(true);
    t.monitor.online();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.uploads).toHaveLength(1);
    t.monitor.stop();
  });

  it('stops when the server says the attempt is over', async () => {
    const t = setup({
      upload: () =>
        Promise.reject(new ApiError('conflict', { status: 409, code: 'ATTEMPT_NOT_ACTIVE' })),
    });
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.camera.stopSpy).toHaveBeenCalled();
  });

  it('reports a refused camera and a lost one, and can try again', async () => {
    let attempts = 0;
    const camera = fakeCamera();
    const t = setup({
      openCamera: () => {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new DeviceError('DENIED')) : Promise.resolve(camera);
      },
    });
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last()).toMatchObject({ camera: 'denied', cameraProblem: 'DENIED' });
    expect(t.reports).toEqual([['CAMERA_DENIED', { reason: 'DENIED' }]]);
    t.monitor.retryCamera();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.last()?.camera).toBe('on');
    camera.end();
    expect(t.last()?.camera).toBe('lost');
    expect(t.reports[1]).toEqual(['CAMERA_LOST', undefined]);
    t.monitor.stop();
  });

  it('snaps right away when the browser’s own detector sees no face or several', async () => {
    let faces = 1;
    const camera = fakeCamera({ faces: () => faces });
    const t = setup({ openCamera: () => Promise.resolve(camera) });
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.uploads.filter((u) => u.trigger === 'VIOLATION')).toHaveLength(0);
    faces = 0;
    await vi.advanceTimersByTimeAsync(5_000);
    const violation = t.uploads.find((u) => u.trigger === 'VIOLATION');
    expect(violation).toMatchObject({
      triggerEvent: 'NO_FACE',
      clientDetections: { detector: 'FACE_DETECTOR', faceCount: 0 },
    });
    t.monitor.stop();
  });

  it('reports sustained sound when audio monitoring is on, and no penalty for declining', async () => {
    let level = 0.3;
    const micStop = vi.fn();
    const microphone: MicrophoneHandle = {
      level: () => level,
      stop: () => {
        micStop();
      },
    };
    const t = setup({
      config: { ...CONFIG, audio: { mode: 'OPTIONAL', sustainSeconds: 3 } },
      openMicrophone: () => Promise.resolve(microphone),
    });
    t.monitor.start();
    await vi.advanceTimersByTimeAsync(3_250);
    expect(t.last()?.audio).toBe('on');
    expect(t.reports).toContainEqual(['AUDIO_ACTIVITY', { durationSeconds: 3, peakLevel: 30 }]);
    level = 0;
    t.monitor.stop();
    expect(micStop).toHaveBeenCalled();

    const declined = setup({
      config: { ...CONFIG, audio: { mode: 'OPTIONAL', sustainSeconds: 3 } },
    });
    declined.monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(declined.last()?.audio).toBe('declined');
    expect(declined.reports).toEqual([]);
    declined.monitor.stop();
  });
});

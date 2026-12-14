import { describe, expect, it } from 'vitest';

import { type SnapshotUpload } from '@/types/exam-monitoring';

import {
  detectionMessages,
  retryDelayMs,
  SnapshotQueue,
  SustainedSoundDetector,
  uploadProfile,
} from './monitoring-rules';

const base = { maxWidth: 640, quality: 0.7 };
const snapshot = (id: string, trigger: SnapshotUpload['trigger'] = 'PERIODIC'): SnapshotUpload => ({
  snapshotId: id,
  capturedAt: '2026-12-12T10:00:00.000Z',
  trigger,
  contentType: 'image/jpeg',
  data: 'AAAA',
});

describe('bandwidth awareness', () => {
  it('sends full snapshots on a good connection', () => {
    expect(
      uploadProfile({ effectiveType: '4g' }, { lastUploadMs: 600, failures: 0 }, base),
    ).toEqual({ quality: 'NORMAL', maxWidth: 640, imageQuality: 0.7, intervalFactor: 1 });
    // Without browser hints (Firefox, Safari) the last upload time decides.
    expect(uploadProfile({}, { lastUploadMs: null, failures: 0 }, base).quality).toBe('NORMAL');
  });

  it('goes smaller and less often on slow or failing connections', () => {
    expect(
      uploadProfile({ effectiveType: '3g' }, { lastUploadMs: 500, failures: 0 }, base),
    ).toEqual({ quality: 'REDUCED', maxWidth: 480, imageQuality: 0.55, intervalFactor: 1.5 });
    expect(uploadProfile({}, { lastUploadMs: 4_000, failures: 0 }, base).quality).toBe('REDUCED');
    expect(
      uploadProfile({ effectiveType: '2g' }, { lastUploadMs: null, failures: 0 }, base),
    ).toEqual({ quality: 'MINIMAL', maxWidth: 320, imageQuality: 0.4, intervalFactor: 2 });
    expect(
      uploadProfile({ saveData: true }, { lastUploadMs: 100, failures: 0 }, base).quality,
    ).toBe('MINIMAL');
    expect(uploadProfile({}, { lastUploadMs: 100, failures: 2 }, base).quality).toBe('MINIMAL');
  });

  it('backs off retries up to a minute', () => {
    expect([1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([2_000, 4_000, 8_000, 16_000, 60_000]);
  });
});

describe('the snapshot queue', () => {
  it('sends in order and retries later with the same id', () => {
    const queue = new SnapshotQueue();
    queue.add(snapshot('a'), 0);
    queue.add(snapshot('b'), 0);
    expect(queue.next(0)).toEqual({ upload: snapshot('a') });
    queue.retryLater('a', 0);
    expect(queue.next(1_000)).toEqual({ waitMs: 1_000 });
    expect(queue.next(2_000)).toEqual({ upload: snapshot('a') });
    queue.retryLater('a', 2_000);
    queue.dueNow(2_500); // back online
    expect(queue.next(2_500)).toEqual({ upload: snapshot('a') });
    queue.remove('a');
    expect(queue.next(2_500)).toEqual({ upload: snapshot('b') });
  });

  it('keeps violation snapshots over periodic ones when full', () => {
    const queue = new SnapshotQueue(2);
    queue.add(snapshot('p1'), 0);
    queue.add(snapshot('v1', 'VIOLATION'), 0);
    queue.add(snapshot('v2', 'VIOLATION'), 0); // the periodic one gives way
    queue.add(snapshot('p2'), 0); // full of violations: the periodic one is not kept
    expect(queue.size).toBe(2);
    expect(queue.next(0)).toEqual({ upload: snapshot('v1', 'VIOLATION') });
    queue.add(snapshot('v3', 'VIOLATION'), 0); // the oldest violation gives way
    queue.remove('v2');
    expect(queue.next(0)).toEqual({ upload: snapshot('v3', 'VIOLATION') });
  });
});

describe('sustained sound', () => {
  it('reports talking that lasts, through short pauses, once per cooldown', () => {
    const detector = new SustainedSoundDetector(8_000, 0.06, 800, 30_000);
    let reported: ReturnType<SustainedSoundDetector['feed']> = null;
    for (let t = 0; t <= 8_000; t += 250) {
      // A short pause in the middle does not break the episode.
      const level = t === 4_000 || t === 4_250 ? 0.01 : 0.2;
      reported = detector.feed(level, t) ?? reported;
    }
    expect(reported).toEqual({ durationSeconds: 8, peakLevel: 20 });
    // Still talking: nothing more during the cooldown.
    for (let t = 8_250; t <= 30_000; t += 250) expect(detector.feed(0.2, t)).toBeNull();
  });

  it('ignores short sounds and a long pause resets', () => {
    const detector = new SustainedSoundDetector(8_000);
    for (let t = 0; t < 3_000; t += 250) expect(detector.feed(0.3, t)).toBeNull();
    for (let t = 3_000; t < 5_000; t += 250) expect(detector.feed(0, t)).toBeNull();
    for (let t = 5_000; t < 12_000; t += 250) expect(detector.feed(0.3, t)).toBeNull();
  });
});

describe('detection messages', () => {
  it('words each finding, most important first', () => {
    expect(detectionMessages(['FACE_TURNED_AWAY', 'MULTIPLE_FACES'])).toEqual([
      'More than one face is visible. Only you should be in view of the camera.',
      'Please face the screen.',
    ]);
    expect(detectionMessages([])).toEqual([]);
  });
});

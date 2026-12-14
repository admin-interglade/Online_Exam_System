import { describe, expect, it } from 'vitest';

import {
  clampCapture,
  defaultMonitoringConfig,
  faceMatchDue,
  findingsOf,
  newDetections,
  resolveMonitoringConfig,
} from '../../src/modules/exam-monitoring/exam-monitoring.rules.js';
import { snapshotBodySchema } from '../../src/modules/exam-monitoring/exam-monitoring.schemas.js';
import { proctorSeverity } from '../../src/modules/exam-runner/exam-runner.rules.js';
import { EXAM_WEBCAM_MONITORING_SETTING } from '../../src/modules/system-settings/index.js';

const face = (confidence: number, turnedAway = false) => ({ confidence, turnedAway });

describe('webcam monitoring configuration', () => {
  it('follows the exam’s proctoring flag and merges the organization override', () => {
    expect(defaultMonitoringConfig(true)).toMatchObject({
      enabled: true,
      snapshotIntervalSeconds: 45,
      audio: 'OFF',
    });
    expect(defaultMonitoringConfig(false).enabled).toBe(false);
    expect(
      resolveMonitoringConfig(false, {
        enabled: true,
        snapshotIntervalSeconds: 30,
        audio: 'OPTIONAL',
      }),
    ).toMatchObject({
      enabled: true,
      snapshotIntervalSeconds: 30,
      audio: 'OPTIONAL',
      maxImageWidth: 640,
    });
  });

  it('rejects settings outside their limits', () => {
    const schema = EXAM_WEBCAM_MONITORING_SETTING.schema;
    expect(schema.safeParse({ snapshotIntervalSeconds: 5 }).success).toBe(false);
    expect(schema.safeParse({ imageQuality: 1 }).success).toBe(false);
    expect(schema.safeParse({ audio: 'ALWAYS' }).success).toBe(false);
    expect(schema.safeParse({ unknown: true }).success).toBe(false);
    expect(schema.safeParse({ snapshotIntervalSeconds: 60, audio: 'OPTIONAL' }).success).toBe(true);
  });
});

describe('snapshot findings', () => {
  it('reports no face, several faces and a face turned away, with a confidence', () => {
    expect(findingsOf({ faces: [] }, null, 0.75)).toEqual({
      faceCount: 0,
      faceConfidence: null,
      turnedAway: null,
      detections: [{ type: 'NO_FACE', confidence: 1 }],
    });
    // A weak candidate does not count as a face, and lowers the certainty of "no face".
    expect(findingsOf({ faces: [face(0.4)] }, null, 0.75).detections).toEqual([
      { type: 'NO_FACE', confidence: 0.6 },
    ]);
    expect(findingsOf({ faces: [face(0.95), face(0.81)] }, null, 0.75).detections).toEqual([
      { type: 'MULTIPLE_FACES', confidence: 0.81 },
    ]);
    expect(findingsOf({ faces: [face(0.9, true)] }, null, 0.75).detections).toEqual([
      { type: 'FACE_TURNED_AWAY', confidence: 0.9 },
    ]);
    expect(findingsOf({ faces: [face(0.97)] }, null, 0.75)).toEqual({
      faceCount: 1,
      faceConfidence: 0.97,
      turnedAway: false,
      detections: [],
    });
  });

  it('flags a potential mismatch only below the threshold, and nothing without analysis', () => {
    expect(findingsOf({ faces: [face(0.97)] }, 0.6, 0.75).detections).toEqual([
      { type: 'FACE_MISMATCH', confidence: 0.4 },
    ]);
    expect(findingsOf({ faces: [face(0.97)] }, 0.8, 0.75).detections).toEqual([]);
    expect(findingsOf(null, null, 0.75)).toEqual({
      faceCount: null,
      faceConfidence: null,
      turnedAway: null,
      detections: [],
    });
  });

  it('records a continuing detection once per episode', () => {
    const now = [
      { type: 'NO_FACE' as const, confidence: 1 },
      { type: 'FACE_MISMATCH' as const, confidence: 0.3 },
    ];
    expect(newDetections(now, ['NO_FACE']).map((d) => d.type)).toEqual(['FACE_MISMATCH']);
    expect(newDetections(now, [])).toHaveLength(2);
  });

  it('checks the face against the verified student at most once per interval', () => {
    const at = new Date('2026-12-12T10:10:00Z');
    expect(faceMatchDue(null, at, 300)).toBe(true);
    expect(faceMatchDue(new Date('2026-12-12T10:06:00Z'), at, 300)).toBe(false);
    expect(faceMatchDue(new Date('2026-12-12T10:05:00Z'), at, 300)).toBe(true);
  });

  it('clamps the capture time into the attempt', () => {
    const start = new Date('2026-12-12T10:00:00Z');
    const now = new Date('2026-12-12T10:30:00Z');
    expect(clampCapture(new Date('2026-12-12T09:00:00Z'), start, now)).toEqual(start);
    expect(clampCapture(new Date('2026-12-12T11:00:00Z'), start, now)).toEqual(now);
  });

  it('grades the detections: a mismatch is flagged, turned away and audio are warnings', () => {
    const policy = { enabled: true, flagAfter: 3 };
    expect(proctorSeverity('FACE_MISMATCH', 0, policy)).toBe('CRITICAL');
    expect(proctorSeverity('FACE_TURNED_AWAY', 9, policy)).toBe('WARNING');
    expect(proctorSeverity('AUDIO_ACTIVITY', 9, policy)).toBe('WARNING');
    expect(proctorSeverity('NO_FACE', 2, policy)).toBe('CRITICAL');
  });
});

describe('snapshot request', () => {
  const body = {
    snapshotId: 'snap-0001',
    capturedAt: new Date().toISOString(),
    trigger: 'PERIODIC',
    contentType: 'image/jpeg',
    data: 'AAAA',
  };

  it('accepts a periodic or violation snapshot and rejects anything else', () => {
    expect(snapshotBodySchema.safeParse(body).success).toBe(true);
    expect(
      snapshotBodySchema.safeParse({
        ...body,
        trigger: 'VIOLATION',
        triggerEvent: 'TAB_SWITCH',
        clientDetections: { detector: 'FACE_DETECTOR', faceCount: 2 },
      }).success,
    ).toBe(true);
    expect(snapshotBodySchema.safeParse({ ...body, trigger: 'RANDOM' }).success).toBe(false);
    expect(snapshotBodySchema.safeParse({ ...body, contentType: 'image/gif' }).success).toBe(false);
    expect(snapshotBodySchema.safeParse({ ...body, snapshotId: 'x' }).success).toBe(false);
    expect(snapshotBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
  });
});

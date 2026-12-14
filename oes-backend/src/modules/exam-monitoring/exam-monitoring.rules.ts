import type { FaceAnalysisResult } from '../../integrations/index.js';
import type { DetectionEventType } from '../exam-runner/index.js';
import type { WebcamMonitoringOverride } from '../system-settings/index.js';

/** Pure rules of webcam and audio monitoring (docs/exam-monitoring-api.md). */

export interface MonitoringConfig {
  enabled: boolean;
  snapshotIntervalSeconds: number;
  maxImageWidth: number;
  imageQuality: number;
  faceMatchIntervalSeconds: number;
  faceMatchThreshold: number;
  audio: 'OFF' | 'OPTIONAL';
  audioSustainSeconds: number;
  maxSnapshots: number;
}

/** Monitoring follows the exam's proctoring flag unless the organization says otherwise. */
export function defaultMonitoringConfig(proctoringEnabled: boolean): MonitoringConfig {
  return {
    enabled: proctoringEnabled,
    snapshotIntervalSeconds: 45,
    maxImageWidth: 640,
    imageQuality: 0.7,
    faceMatchIntervalSeconds: 300,
    faceMatchThreshold: 0.75,
    audio: 'OFF',
    audioSustainSeconds: 8,
    maxSnapshots: 300,
  };
}

export function resolveMonitoringConfig(
  proctoringEnabled: boolean,
  override: WebcamMonitoringOverride | null,
): MonitoringConfig {
  return { ...defaultMonitoringConfig(proctoringEnabled), ...override };
}

/** A face below this detector confidence is not counted. */
export const MIN_FACE_CONFIDENCE = 0.6;

/** Seconds the server waits for the face analysis or the face match of one snapshot. */
export const ANALYSIS_TIMEOUT_MS = 10_000;

export interface SnapshotFindings {
  faceCount: number | null;
  /** Confidence of the face counted (the best one), null without analysis or face. */
  faceConfidence: number | null;
  turnedAway: boolean | null;
  /** What the snapshot shows, each with the confidence of that finding (0 to 1, or null). */
  detections: { type: DetectionEventType; confidence: number | null }[];
}

const round3 = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;

/**
 * What a snapshot shows, from the face analysis (null: it failed) and the face-match score (null:
 * not checked this time). Never a verdict: each finding is a signal for a reviewer.
 */
export function findingsOf(
  analysis: FaceAnalysisResult | null,
  matchScore: number | null,
  threshold: number,
): SnapshotFindings {
  const detections: SnapshotFindings['detections'] = [];
  let faceCount: number | null = null;
  let faceConfidence: number | null = null;
  let turnedAway: boolean | null = null;
  if (analysis) {
    const sorted = [...analysis.faces].sort((a, b) => b.confidence - a.confidence);
    const counted = sorted.filter((face) => face.confidence >= MIN_FACE_CONFIDENCE);
    faceCount = counted.length;
    const best = counted[0];
    faceConfidence = best ? round3(best.confidence) : null;
    turnedAway = best ? best.turnedAway : null;
    if (counted.length === 0) {
      // How sure "no face" is: the opposite of the best (uncounted) candidate face.
      detections.push({ type: 'NO_FACE', confidence: round3(1 - (sorted[0]?.confidence ?? 0)) });
    } else if (counted.length > 1) {
      detections.push({ type: 'MULTIPLE_FACES', confidence: round3(counted[1]?.confidence ?? 0) });
    } else if (best?.turnedAway) {
      detections.push({ type: 'FACE_TURNED_AWAY', confidence: round3(best.confidence) });
    }
  }
  if (matchScore !== null && matchScore < threshold) {
    detections.push({ type: 'FACE_MISMATCH', confidence: round3(1 - matchScore) });
  }
  return { faceCount, faceConfidence, turnedAway, detections };
}

/**
 * The detections that start a new episode: one that the previous snapshot already showed is
 * the same episode (a student out of view for three snapshots is one NO_FACE event, not three).
 */
export function newDetections<T extends { type: DetectionEventType }>(
  current: readonly T[],
  previous: readonly string[],
): T[] {
  return current.filter((detection) => !previous.includes(detection.type));
}

/** Whether this snapshot is checked against the verified face (one face, interval elapsed). */
export function faceMatchDue(
  lastCheckedAt: Date | null,
  capturedAt: Date,
  intervalSeconds: number,
): boolean {
  if (lastCheckedAt === null) return true;
  return capturedAt.getTime() - lastCheckedAt.getTime() >= intervalSeconds * 1000;
}

/** The client's capture time, clamped into the attempt (never before it, never in the future). */
export function clampCapture(claimed: Date, startedAt: Date, now: Date): Date {
  return new Date(Math.min(Math.max(claimed.getTime(), startedAt.getTime()), now.getTime()));
}

/** The position after the last event of a timeline page: `occurredAt` and id, URL-safe. */
export function encodeTimelineCursor(after: { occurredAt: Date; id: string }): string {
  return Buffer.from(`${after.occurredAt.toISOString()}|${after.id}`, 'utf8').toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The position a cursor names, or null when it is not one this server made. */
export function decodeTimelineCursor(cursor: string): { occurredAt: Date; id: string } | null {
  const [time, id, extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (time === undefined || id === undefined || extra !== undefined || !UUID.test(id)) return null;
  const occurredAt = new Date(time);
  return Number.isNaN(occurredAt.getTime()) || occurredAt.toISOString() !== time
    ? null
    : { occurredAt, id };
}

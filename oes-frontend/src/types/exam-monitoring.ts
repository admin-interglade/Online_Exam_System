/** Webcam and audio monitoring during an exam (oes-backend docs/exam-monitoring-api.md). */

export interface MonitoringConfig {
  enabled: boolean;
  snapshotIntervalSeconds: number;
  maxImageWidth: number;
  /** JPEG quality to start from, 0.3 to 0.95. */
  imageQuality: number;
  audio: { mode: 'OFF' | 'OPTIONAL'; sustainSeconds: number };
}

export const DETECTION_TYPES = [
  'NO_FACE',
  'MULTIPLE_FACES',
  'FACE_TURNED_AWAY',
  'FACE_MISMATCH',
] as const;
export type DetectionType = (typeof DETECTION_TYPES)[number];

export type SnapshotTrigger = 'PERIODIC' | 'VIOLATION';

export interface SnapshotUpload {
  /** Chosen once per snapshot and reused on every retry. */
  snapshotId: string;
  capturedAt: string;
  trigger: SnapshotTrigger;
  triggerEvent?: string;
  contentType: 'image/jpeg';
  /** Base64, without a data: prefix. */
  data: string;
  clientDetections?: { detector: 'FACE_DETECTOR'; faceCount: number };
}

export interface SnapshotResult {
  snapshotId: string;
  recorded: boolean;
  duplicate: boolean;
  analysisStatus: 'RECEIVED' | 'ANALYZED' | 'FAILED' | null;
  /** What the server saw in the snapshot, each with its confidence (0 to 1) when known. */
  detections: { type: DetectionType; confidence: number | null }[];
  violationCount: number;
  /** Set when a detection ended the exam under the configured policy. */
  attemptStatus: 'FORCED_SUBMITTED' | null;
}

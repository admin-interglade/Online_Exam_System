import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { STUDENT_EXAM_RUNNER_ENDPOINTS as ENDPOINTS } from '@/services/endpoints';
import {
  DETECTION_TYPES,
  type MonitoringConfig,
  type SnapshotResult,
  type SnapshotUpload,
} from '@/types/exam-monitoring';

import { sessionOptions } from './exam-session';

/** Uploads go through slow networks: give them longer than an ordinary call. */
const UPLOAD_TIMEOUT_MS = 30_000;

function fraction(value: unknown, min = 0, max = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new ShapeError();
  }
  return value;
}

export function parseMonitoringConfig(payload: unknown): MonitoringConfig {
  return parseEnvelope(payload, 'monitoring settings', (data) => {
    const raw = record(data);
    const audio = record(raw.audio);
    const config = {
      enabled: bool(raw.enabled),
      snapshotIntervalSeconds: count(raw.snapshotIntervalSeconds),
      maxImageWidth: count(raw.maxImageWidth),
      imageQuality: fraction(raw.imageQuality, 0.1, 1),
      audio: {
        mode: oneOf(audio.mode, ['OFF', 'OPTIONAL'] as const),
        sustainSeconds: count(audio.sustainSeconds),
      },
    };
    if (config.snapshotIntervalSeconds < 5 || config.maxImageWidth < 64) throw new ShapeError();
    if (config.audio.sustainSeconds < 1) throw new ShapeError();
    return config;
  });
}

export function parseSnapshotResult(payload: unknown): SnapshotResult {
  return parseEnvelope(payload, 'snapshot', (data) => {
    const raw = record(data);
    return {
      snapshotId: text(raw.snapshotId),
      recorded: bool(raw.recorded),
      duplicate: bool(raw.duplicate),
      analysisStatus:
        raw.analysisStatus === null
          ? null
          : oneOf(raw.analysisStatus, ['RECEIVED', 'ANALYZED', 'FAILED'] as const),
      detections: list(raw.detections).map((item) => {
        const detection = record(item);
        return {
          type: oneOf(detection.type, DETECTION_TYPES),
          confidence: detection.confidence === null ? null : fraction(detection.confidence),
        };
      }),
      violationCount: count(raw.violationCount),
      attemptStatus:
        raw.attemptStatus === undefined || raw.attemptStatus === null
          ? null
          : oneOf(raw.attemptStatus, ['FORCED_SUBMITTED'] as const),
    };
  });
}

/** Webcam monitoring of the student's running attempt (docs/exam-monitoring-api.md). */
export const examMonitoringService = {
  async fetchConfig(attemptId: string): Promise<MonitoringConfig> {
    return parseMonitoringConfig(
      await http.get<unknown>(ENDPOINTS.monitoring(attemptId), sessionOptions(attemptId)),
    );
  },

  async uploadSnapshot(attemptId: string, snapshot: SnapshotUpload): Promise<SnapshotResult> {
    return parseSnapshotResult(
      await http.post<unknown>(ENDPOINTS.snapshots(attemptId), snapshot, {
        ...sessionOptions(attemptId),
        timeout: UPLOAD_TIMEOUT_MS,
      }),
    );
  },
};

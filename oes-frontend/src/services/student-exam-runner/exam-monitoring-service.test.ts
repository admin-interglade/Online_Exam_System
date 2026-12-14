import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { parseMonitoringConfig, parseSnapshotResult } from './exam-monitoring-service';

const config = {
  enabled: true,
  snapshotIntervalSeconds: 45,
  maxImageWidth: 640,
  imageQuality: 0.7,
  audio: { mode: 'OPTIONAL', sustainSeconds: 8 },
};

const snapshot = {
  snapshotId: 'ws-0001',
  recorded: true,
  duplicate: false,
  analysisStatus: 'ANALYZED',
  detections: [{ type: 'MULTIPLE_FACES', confidence: 0.81 }],
  violationCount: 2,
};

describe('monitoring parsers', () => {
  it('reads the monitoring settings', () => {
    expect(parseMonitoringConfig({ data: config })).toEqual(config);
    expect(() => parseMonitoringConfig({ data: { ...config, imageQuality: 3 } })).toThrow(ApiError);
    expect(() =>
      parseMonitoringConfig({ data: { ...config, audio: { mode: 'ALWAYS', sustainSeconds: 8 } } }),
    ).toThrow(ApiError);
    expect(() =>
      parseMonitoringConfig({ data: { ...config, snapshotIntervalSeconds: 0 } }),
    ).toThrow(ApiError);
  });

  it('reads a snapshot result with the server’s findings and status', () => {
    expect(parseSnapshotResult({ data: snapshot })).toEqual({ ...snapshot, attemptStatus: null });
    expect(
      parseSnapshotResult({
        data: {
          ...snapshot,
          analysisStatus: null,
          detections: [],
          attemptStatus: 'FORCED_SUBMITTED',
        },
      }),
    ).toMatchObject({ analysisStatus: null, attemptStatus: 'FORCED_SUBMITTED' });
    expect(() =>
      parseSnapshotResult({
        data: { ...snapshot, detections: [{ type: 'GHOST', confidence: 1 }] },
      }),
    ).toThrow(ApiError);
    expect(() =>
      parseSnapshotResult({
        data: { ...snapshot, detections: [{ type: 'NO_FACE', confidence: 1.5 }] },
      }),
    ).toThrow(ApiError);
  });
});

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { isApiError } from '@/services/api/api-error';
import { examMonitoringService } from '@/services/student-exam-runner/exam-monitoring-service';
import {
  type DetectionType,
  type SnapshotResult,
  type SnapshotUpload,
} from '@/types/exam-monitoring';
import { type ProctorEventInput } from '@/types/exam-runner';

import { isNetworkFailure } from '../runner-model';
import { networkHints, openCamera, openMicrophone } from './devices';
import { type MonitorStatus, WebcamMonitor } from './webcam-monitor';

export const examMonitoringQueryKey = (attemptId: string) =>
  ['student', 'exam-monitoring', attemptId] as const;

/** Codes that mean the attempt is over (or not this window's): monitoring stops. */
const FINAL_CODES = new Set([
  'ATTEMPT_NOT_ACTIVE',
  'ATTEMPT_NOT_FOUND',
  'EXAM_TIME_EXPIRED',
  'EXAM_ALREADY_SUBMITTED',
  'SESSION_REPLACED',
  'SESSION_ACTIVE_ELSEWHERE',
  'CONFLICT',
]);

const isRetriable = (error: unknown) =>
  isNetworkFailure(error) ||
  (isApiError(error) &&
    error.status !== undefined &&
    (error.status >= 500 || error.status === 429));
const isFinal = (error: unknown) =>
  isApiError(error) && error.code !== undefined && FINAL_CODES.has(error.code);

interface Options {
  attemptId: string;
  running: boolean;
  upload: (snapshot: SnapshotUpload) => Promise<SnapshotResult>;
  report: (type: ProctorEventInput['eventType'], metadata?: ProctorEventInput['metadata']) => void;
}

export interface WebcamMonitoring {
  /** Null while the settings load, or when this exam is not monitored by webcam. */
  status: MonitorStatus | null;
  stream: MediaStream | null;
  /** What the latest analyzed snapshot showed (replaced by each new one). */
  detections: { id: string; types: DetectionType[] } | null;
  dismissDetections: () => void;
  retryCamera: () => void;
  /** An immediate snapshot after a violation the page saw. */
  /**
   * Takes a snapshot for a violation now; returns its id (the event that caused it carries the id
   * as `snapshotRef`), or null when the camera is off or one was taken less than 10 s ago.
   */
  captureNow: (triggerEvent: string) => string | null;
  /** The settings could not be loaded (the exam goes on without webcam monitoring). */
  configFailed: boolean;
}

/** Webcam and audio monitoring of a running attempt, when the exam's settings ask for it. */
export function useWebcamMonitoring({
  attemptId,
  running,
  upload,
  report,
}: Options): WebcamMonitoring {
  const config = useQuery({
    queryKey: examMonitoringQueryKey(attemptId),
    queryFn: () => examMonitoringService.fetchConfig(attemptId),
    enabled: running,
    staleTime: Infinity,
    retry: 2,
  });
  const uploadRef = useRef(upload);
  const reportRef = useRef(report);
  const monitorRef = useRef<WebcamMonitor | null>(null);
  const [status, setStatus] = useState<MonitorStatus | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [detections, setDetections] = useState<WebcamMonitoring['detections']>(null);

  useEffect(() => {
    uploadRef.current = upload;
    reportRef.current = report;
  }, [upload, report]);

  const settings = config.data;
  useEffect(() => {
    if (!running || !settings?.enabled) return;
    const monitor = new WebcamMonitor({
      config: settings,
      openCamera,
      openMicrophone,
      upload: (snapshot) => uploadRef.current(snapshot),
      report: (type, metadata) => {
        reportRef.current(type, metadata);
      },
      isRetriable,
      isFinal,
      network: () => ({ ...networkHints(), online: navigator.onLine }),
      onStatus: (next) => {
        setStatus(next);
        setStream(monitor.stream);
      },
      onResult: (result) => {
        if (result.analysisStatus !== 'ANALYZED') return;
        setDetections(
          result.detections.length > 0
            ? { id: result.snapshotId, types: result.detections.map((d) => d.type) }
            : null,
        );
      },
    });
    monitorRef.current = monitor;
    monitor.start();
    const onOnline = () => {
      monitor.online();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      monitor.stop();
      monitorRef.current = null;
      setStatus(null);
      setStream(null);
    };
  }, [running, settings]);

  const dismissDetections = useCallback(() => {
    setDetections(null);
  }, []);
  const retryCamera = useCallback(() => {
    monitorRef.current?.retryCamera();
  }, []);
  const captureNow = useCallback(
    (triggerEvent: string): string | null => monitorRef.current?.captureNow(triggerEvent) ?? null,
    [],
  );

  return {
    status: running ? status : null,
    stream: running ? stream : null,
    detections: running ? detections : null,
    dismissDetections,
    retryCamera,
    captureNow,
    configFailed: config.isError,
  };
}

import { useEffect, useRef } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons';

import { detectionMessages } from './monitoring-rules';
import { type WebcamMonitoring } from './use-webcam-monitoring';
import { type MonitorStatus } from './webcam-monitor';

import styles from './Webcam.module.css';

const CAMERA_TEXT: Record<MonitorStatus['camera'], string> = {
  off: 'Camera off',
  starting: 'Starting the camera…',
  on: 'Camera on: snapshots are taken during the exam',
  denied: 'Camera blocked',
  unavailable: 'Camera not available',
  lost: 'Camera disconnected',
};

const AUDIO_TEXT: Partial<Record<MonitorStatus['audio'], string>> = {
  on: 'Microphone on: only sound levels are checked, nothing is recorded',
  declined: 'Microphone not used',
  unavailable: 'Microphone not available',
};

function lastSent(at: number | null): string | null {
  if (at === null) return null;
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * The student's view of webcam monitoring: a small preview of their own camera, its state in
 * words, upload progress, and warnings about what the latest snapshot showed.
 */
export function WebcamPanel({ monitoring }: { monitoring: WebcamMonitoring }) {
  const { status, stream, detections } = monitoring;
  const preview = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = preview.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) {
      void Promise.resolve()
        .then(() => video.play())
        .catch(() => undefined);
    }
  }, [stream]);

  if (!status) return null;
  const cameraTrouble =
    status.camera === 'denied' || status.camera === 'unavailable' || status.camera === 'lost';
  const sent = lastSent(status.lastUploadedAt);
  const messages = detections ? detectionMessages(detections.types) : [];

  return (
    <section className={styles.panel} aria-label="Exam monitoring">
      <div className={styles.row}>
        <div className={styles.preview} aria-hidden="true">
          {stream ? <video ref={preview} muted playsInline className={styles.video} /> : null}
        </div>
        <div className={styles.details}>
          <p className={styles.state} role="status">
            {CAMERA_TEXT[status.camera]}
          </p>
          {status.audio !== 'off' && AUDIO_TEXT[status.audio] ? (
            <p className={styles.note}>{AUDIO_TEXT[status.audio]}</p>
          ) : null}
          {status.camera === 'on' ? (
            <p className={styles.note}>
              {status.pending > 0
                ? `${String(status.pending)} snapshot${status.pending === 1 ? '' : 's'} waiting to upload`
                : sent
                  ? `Last snapshot sent at ${sent}`
                  : 'First snapshot in a moment'}
              {status.quality !== 'NORMAL' ? ' (smaller images on this connection)' : ''}
            </p>
          ) : null}
          {cameraTrouble ? (
            <Button variant="secondary" size="sm" onClick={monitoring.retryCamera}>
              Turn camera on
            </Button>
          ) : null}
        </div>
      </div>
      {status.camera === 'denied' ? (
        <Alert status="warning" title="Allow the camera to continue being monitored">
          Your exam continues, but this is recorded. Allow camera access in your browser’s address
          bar, then select Turn camera on.
        </Alert>
      ) : null}
      {status.uploadTrouble ? (
        <Alert status="info">
          Snapshots are not reaching the server right now. They are kept and sent again
          automatically; keep working on your exam.
        </Alert>
      ) : null}
      {messages.length > 0 && detections ? (
        <Alert
          key={detections.id}
          status="warning"
          title={messages[0]}
          onDismiss={monitoring.dismissDetections}
        >
          {messages.slice(1).join(' ')}
          {messages.length > 1 ? ' ' : ''}
          Automated checks can be wrong: a reviewer looks at this before any decision.
        </Alert>
      ) : null}
    </section>
  );
}

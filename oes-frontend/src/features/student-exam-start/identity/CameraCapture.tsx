import { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, Send, VideoOff } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { type CapturedImage } from '@/types/exam-identity';

import {
  CAMERA_PROBLEMS,
  type CameraProblem,
  cameraProblemOf,
  CaptureError,
  captureFrame,
  openCamera,
  stopStream,
} from './camera';

import styles from './Identity.module.css';

interface CameraCaptureProps {
  /** What is being photographed, e.g. "selfie" or "ID card" (used in labels). */
  readonly subject: string;
  readonly facing: 'user' | 'environment';
  /** Mirror the live preview (a selfie feels natural mirrored; the image itself is not). */
  readonly mirrored?: boolean;
  readonly disabled?: boolean;
  /** The parent is sending the picture: the buttons wait. */
  readonly submitting?: boolean;
  readonly onSubmit: (image: CapturedImage) => void;
}

type Phase = 'idle' | 'starting' | 'live' | 'captured';

/**
 * Turn the camera on, take a picture, review it, then send it or take another. The camera runs
 * only while the live preview is shown; it is switched off as soon as a picture is taken.
 */
export function CameraCapture({
  subject,
  facing,
  mirrored = false,
  disabled = false,
  submitting = false,
  onSubmit,
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [image, setImage] = useState<CapturedImage | null>(null);

  const stop = () => {
    stopStream(streamRef.current);
    streamRef.current = null;
  };

  // Never leave the camera on, whatever unmounts this component.
  useEffect(() => stop, []);

  // The preview URL belongs to this component: release it when replaced or unmounted.
  useEffect(() => {
    const url = image?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [image]);

  useEffect(() => {
    const video = videoRef.current;
    if (phase !== 'live' || !video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    // Autoplay of a muted inline video is allowed; a refusal just leaves the first frame.
    Promise.resolve()
      .then(() => video.play())
      .catch(() => undefined);
  }, [phase]);

  const start = async () => {
    setProblem(null);
    setCaptureError(null);
    setPhase('starting');
    try {
      stop();
      streamRef.current = await openCamera(facing);
      setPhase('live');
    } catch (error) {
      setProblem(cameraProblemOf(error));
      setPhase('idle');
    }
  };

  const take = async () => {
    const video = videoRef.current;
    if (!video) return;
    setCaptureError(null);
    try {
      const captured = await captureFrame(video);
      stop();
      setImage(captured);
      setPhase('captured');
    } catch (error) {
      setCaptureError(
        error instanceof CaptureError
          ? error.message
          : 'The picture could not be taken. Try again.',
      );
    }
  };

  const retake = () => {
    setImage(null);
    void start();
  };

  const turnOff = () => {
    stop();
    setPhase('idle');
  };

  return (
    <div className={styles.capture}>
      {problem && (
        <Alert status="error" title={CAMERA_PROBLEMS[problem].message}>
          {CAMERA_PROBLEMS[problem].action}
        </Alert>
      )}
      {captureError && (
        <Alert status="error" title="Capture failed">
          {captureError}
        </Alert>
      )}

      {(phase === 'live' || phase === 'starting') && (
        <div className={styles.frame}>
          <video
            ref={videoRef}
            className={mirrored ? styles.mirrored : undefined}
            muted
            playsInline
            aria-label={`Live camera preview for your ${subject}`}
          />
        </div>
      )}
      {phase === 'captured' && image && (
        <div className={styles.frame}>
          <img src={image.previewUrl} alt={`Your ${subject}, ready to send`} />
        </div>
      )}

      <div className={styles.actions}>
        {phase === 'idle' && (
          <Button
            leadingIcon={<Camera aria-hidden="true" />}
            disabled={disabled}
            onClick={() => void start()}
          >
            {problem ? 'Try the camera again' : 'Turn on camera'}
          </Button>
        )}
        {phase === 'starting' && <Button loading>Starting the camera…</Button>}
        {phase === 'live' && (
          <>
            <Button
              leadingIcon={<Camera aria-hidden="true" />}
              disabled={disabled}
              onClick={() => void take()}
            >
              Take {subject}
            </Button>
            <Button
              variant="secondary"
              leadingIcon={<VideoOff aria-hidden="true" />}
              onClick={turnOff}
            >
              Turn off camera
            </Button>
          </>
        )}
        {phase === 'captured' && image && (
          <>
            <Button
              leadingIcon={<Send aria-hidden="true" />}
              loading={submitting}
              disabled={disabled}
              onClick={() => {
                if (!submitting) onSubmit(image);
              }}
            >
              Use this {subject}
            </Button>
            <Button
              variant="secondary"
              leadingIcon={<RotateCcw aria-hidden="true" />}
              disabled={submitting}
              onClick={retake}
            >
              Retake
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

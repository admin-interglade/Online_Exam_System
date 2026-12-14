import { type CapturedImage } from '@/types/exam-identity';

/**
 * Camera access and still capture for identity verification. Nothing is recorded: a stream is
 * opened only while the student is taking a picture and is stopped as soon as one is taken.
 */

/** Below the server's 512,000-byte limit, with room to spare. */
export const MAX_EVIDENCE_BYTES = 480_000;
const MAX_WIDTH = 960;
const JPEG_QUALITIES = [0.85, 0.72, 0.6, 0.48, 0.36] as const;

export type CameraProblem = 'DENIED' | 'NONE' | 'BUSY' | 'UNSUPPORTED' | 'OTHER';

export const CAMERA_PROBLEMS: Readonly<
  Record<CameraProblem, { readonly message: string; readonly action: string }>
> = {
  DENIED: {
    message: 'Camera access was blocked.',
    action:
      'Allow camera access for this site (the camera icon in the address bar or your browser settings), then try again.',
  },
  NONE: {
    message: 'No camera was found.',
    action: 'Connect a camera and try again.',
  },
  BUSY: {
    message: 'The camera could not be started. Another app may be using it.',
    action: 'Close other apps that use the camera, then try again.',
  },
  UNSUPPORTED: {
    message: 'This browser cannot use the camera.',
    action: 'Use a supported browser on a secure (https) connection.',
  },
  OTHER: {
    message: 'The camera could not be started.',
    action: 'Try again. If it keeps failing, try another browser.',
  },
};

export class CameraError extends Error {
  constructor(readonly problem: CameraProblem) {
    super(CAMERA_PROBLEMS[problem].message);
    this.name = 'CameraError';
  }
}

export class CaptureError extends Error {
  constructor(message = 'The picture could not be taken. Try again.') {
    super(message);
    this.name = 'CaptureError';
  }
}

export function cameraProblemOf(error: unknown): CameraProblem {
  if (error instanceof CameraError) return error.problem;
  const name =
    typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'DENIED';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'NONE';
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
    return 'BUSY';
  }
  return 'OTHER';
}

export interface CameraDevices {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
}

function defaultDevices(): CameraDevices | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
}

/**
 * Opens the camera facing the student (`user`) or the back camera (`environment`, for an ID
 * card), falling back to any camera when that one does not exist.
 */
export async function openCamera(
  facing: 'user' | 'environment',
  devices: CameraDevices | undefined = defaultDevices(),
): Promise<MediaStream> {
  if (typeof devices?.getUserMedia !== 'function') throw new CameraError('UNSUPPORTED');
  try {
    return await devices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 } },
      audio: false,
    });
  } catch (error) {
    const problem = cameraProblemOf(error);
    if (problem !== 'NONE' && (error as { name?: string }).name !== 'OverconstrainedError') {
      throw new CameraError(problem);
    }
  }
  try {
    return await devices.getUserMedia({ video: true, audio: false });
  } catch (error) {
    throw new CameraError(cameraProblemOf(error));
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => {
    track.stop();
  });
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
}

/** Standard base64 of the bytes (no `data:` prefix), built in chunks to stay fast. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Takes a still JPEG of the current video frame, scaled to at most 960 px wide and compressed
 * until it fits the size limit. Throws CaptureError when no frame is available.
 */
export async function captureFrame(video: HTMLVideoElement): Promise<CapturedImage> {
  const { videoWidth, videoHeight } = video;
  if (videoWidth === 0 || videoHeight === 0) {
    throw new CaptureError('The camera is not ready yet. Wait a moment and try again.');
  }
  const scale = Math.min(1, MAX_WIDTH / videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new CaptureError();
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  for (const quality of JPEG_QUALITIES) {
    const blob = await toBlob(canvas, quality);
    if (!blob) throw new CaptureError();
    if (blob.size <= MAX_EVIDENCE_BYTES) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return {
        contentType: 'image/jpeg',
        data: toBase64(bytes),
        previewUrl: URL.createObjectURL(blob),
        sizeBytes: blob.size,
      };
    }
  }
  throw new CaptureError(
    'The picture is too large to send. Move closer to the light and try again.',
  );
}

/** A new id per capture (8 to 64 of A-Z, a-z, 0-9, - and _), so a resend is never doubled. */
export function newSubmissionId(prefix: 'SELFIE' | 'IDCARD'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${random}`;
}

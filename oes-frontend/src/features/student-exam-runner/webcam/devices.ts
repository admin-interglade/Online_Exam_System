/**
 * The browser side of webcam and audio monitoring: opening the devices, grabbing a compressed
 * frame and reading the microphone level. Kept small and swappable (the monitor takes these as
 * dependencies), so tests never touch real devices.
 */

export type DeviceProblem = 'DENIED' | 'NOT_FOUND' | 'IN_USE' | 'UNSUPPORTED' | 'UNKNOWN';

export class DeviceError extends Error {
  constructor(readonly problem: DeviceProblem) {
    super(problem);
    this.name = 'DeviceError';
  }
}

function deviceProblem(error: unknown): DeviceProblem {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'DENIED';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'NOT_FOUND';
  if (name === 'NotReadableError' || name === 'AbortError') return 'IN_USE';
  return 'UNKNOWN';
}

async function getMedia(constraints: MediaStreamConstraints): Promise<MediaStream> {
  // Missing outside a secure context (http) and in old browsers, whatever the types say.
  const media = (navigator as { mediaDevices?: Partial<MediaDevices> }).mediaDevices;
  if (!media?.getUserMedia) throw new DeviceError('UNSUPPORTED');
  try {
    return await media.getUserMedia(constraints);
  } catch (error) {
    throw new DeviceError(deviceProblem(error));
  }
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export interface CameraHandle {
  readonly stream: MediaStream;
  /** One frame as base64 JPEG, at most `maxWidth` wide and about `maxBytes` big. */
  grab(options: { maxWidth: number; quality: number; maxBytes?: number }): Promise<string>;
  /** Faces in view by the browser's own detector; null where the browser has none. */
  countFaces(): Promise<number | null>;
  readonly hasFaceDetector: boolean;
  /** Called once when the camera stops by itself (unplugged, taken by another app, revoked). */
  onEnded(listener: () => void): void;
  stop(): void;
}

interface NativeFaceDetector {
  detect(source: CanvasImageSource): Promise<unknown[]>;
}

/** Chrome's Shape Detection API (`FaceDetector`), where it exists; null everywhere else. */
function nativeFaceDetector(): NativeFaceDetector | null {
  const Detector = (globalThis as { FaceDetector?: new (options: object) => NativeFaceDetector })
    .FaceDetector;
  if (typeof Detector !== 'function') return null;
  try {
    return new Detector({ fastMode: true, maxDetectedFaces: 3 });
  } catch {
    return null;
  }
}

function blobOf(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
}

async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Opens the front camera at a low frame rate (snapshots need few frames: less CPU and battery)
 * and returns a handle that grabs compressed frames from it.
 */
export async function openCamera(): Promise<CameraHandle> {
  const stream = await getMedia({
    audio: false,
    video: {
      facingMode: 'user',
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 5, max: 15 },
    },
  });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    // Some browsers refuse play() without a gesture; frames still arrive once metadata loads.
  }
  const canvas = document.createElement('canvas');
  const detector = nativeFaceDetector();
  const endedListeners: (() => void)[] = [];
  let stopped = false;
  for (const track of stream.getVideoTracks()) {
    track.addEventListener('ended', () => {
      if (stopped) return;
      stopped = true;
      for (const listener of endedListeners) listener();
    });
  }

  return {
    stream,
    hasFaceDetector: detector !== null,
    async grab({ maxWidth, quality, maxBytes = 480_000 }) {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) throw new DeviceError('UNKNOWN');
      const scale = Math.min(1, maxWidth / width);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new DeviceError('UNSUPPORTED');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      let current = quality;
      let blob = await blobOf(canvas, current);
      while (blob && blob.size > maxBytes && current > 0.3) {
        current -= 0.1;
        blob = await blobOf(canvas, current);
      }
      if (!blob || blob.size > maxBytes) throw new DeviceError('UNKNOWN');
      return base64Of(blob);
    },
    async countFaces() {
      if (!detector || !video.videoWidth) return null;
      try {
        return (await detector.detect(video)).length;
      } catch {
        return null;
      }
    },
    onEnded(listener) {
      endedListeners.push(listener);
    },
    stop() {
      stopped = true;
      stopStream(stream);
      video.srcObject = null;
    },
  };
}

export interface MicrophoneHandle {
  /** The current loudness, 0 to 1 (RMS of the waveform). */
  level(): number;
  stop(): void;
}

/** Opens the microphone for levels only: nothing is recorded, stored or sent. */
export async function openMicrophone(): Promise<MicrophoneHandle> {
  const audioWindow = window as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const AudioContextClass = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
  if (!AudioContextClass) throw new DeviceError('UNSUPPORTED');
  const stream = await getMedia({
    video: false,
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
  });
  const context = new AudioContextClass();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    level() {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      return Math.sqrt(sum / samples.length);
    },
    stop() {
      stopStream(stream);
      void context.close().catch(() => undefined);
    },
  };
}

/** What the browser says about the connection (Chromium); empty elsewhere. */
export function networkHints(): { effectiveType?: string; saveData?: boolean } {
  const connection = (
    navigator as Navigator & { connection?: { effectiveType?: unknown; saveData?: unknown } }
  ).connection;
  return {
    ...(typeof connection?.effectiveType === 'string'
      ? { effectiveType: connection.effectiveType }
      : {}),
    ...(typeof connection?.saveData === 'boolean' ? { saveData: connection.saveData } : {}),
  };
}

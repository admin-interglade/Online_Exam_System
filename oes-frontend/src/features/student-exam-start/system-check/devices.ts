import { logger } from '@/services/logger';
import { type RequirementLevel } from '@/types/exam-eligibility';

import { type CheckOutcome } from './types';

export type MediaKind = 'webcam' | 'microphone';

export interface StreamLike {
  getTracks: () => readonly { stop: () => void }[];
}

/** The part of `navigator.mediaDevices` the check uses (so tests can supply their own). */
export interface MediaDevicesLike {
  enumerateDevices: () => Promise<readonly { kind: string }[]>;
  getUserMedia: (constraints: { video?: boolean; audio?: boolean }) => Promise<StreamLike>;
}

const KIND = {
  webcam: { device: 'videoinput', constraint: { video: true }, noun: 'camera', Noun: 'Camera' },
  microphone: {
    device: 'audioinput',
    constraint: { audio: true },
    noun: 'microphone',
    Noun: 'Microphone',
  },
} as const;

type Reason = 'DENIED' | 'NONE' | 'BUSY' | 'UNSUPPORTED' | 'OTHER';

function reasonOf(error: unknown): Reason {
  const name =
    typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'DENIED';
  }
  if (
    name === 'NotFoundError' ||
    name === 'OverconstrainedError' ||
    name === 'DevicesNotFoundError'
  ) {
    return 'NONE';
  }
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
    return 'BUSY';
  }
  return 'OTHER';
}

function failure(kind: MediaKind, level: RequirementLevel, reason: Reason): CheckOutcome {
  // Proctoring initialization problems (camera or microphone cannot be used) matter to support.
  logger.warn('Proctoring device could not be initialised', {
    operation: 'proctoring.init',
    errorCode: reason,
    details: { device: kind, required: level === 'REQUIRED' },
  });
  const { noun, Noun } = KIND[kind];
  // A required device that fails blocks the exam; an optional one only warns.
  const status = level === 'REQUIRED' ? 'FAILED' : 'WARNING';
  switch (reason) {
    case 'DENIED':
      return {
        status,
        message: `${Noun} access was blocked.`,
        action: `Allow ${noun} access for this site in your browser settings, then run the check again.`,
      };
    case 'NONE':
      return {
        status,
        message: `No ${noun} was found.`,
        action: `Connect a ${noun} and run the check again.`,
      };
    case 'BUSY':
      return {
        status,
        message: `The ${noun} could not be started. Another app may be using it.`,
        action: `Close other apps that use the ${noun}, then run the check again.`,
      };
    case 'UNSUPPORTED':
      return {
        status,
        message: `This browser cannot access the ${noun}.`,
        action: 'Use a supported browser on a secure (https) connection.',
      };
    default:
      return {
        status,
        message: `The ${noun} could not be checked.`,
        action: 'Run the check again. If it keeps failing, try another browser.',
      };
  }
}

/**
 * Checks that a camera or microphone exists and that the browser lets the page use it. The
 * stream opened for the test is always stopped straight away: nothing keeps recording.
 * A device that is not required is not touched at all.
 */
export async function checkMediaDevice(
  kind: MediaKind,
  level: RequirementLevel,
  mediaDevices: MediaDevicesLike | undefined,
): Promise<CheckOutcome> {
  const { constraint, device, Noun } = KIND[kind];
  if (level === 'NOT_REQUIRED') {
    return { status: 'NOT_REQUIRED', message: 'Not required for this exam.', action: null };
  }
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    return failure(kind, level, 'UNSUPPORTED');
  }
  try {
    const devices = await mediaDevices.enumerateDevices();
    if (!devices.some((item) => item.kind === device)) return failure(kind, level, 'NONE');
  } catch {
    // Listing the devices is only a hint; asking for access below decides.
  }
  let stream: StreamLike | null = null;
  try {
    stream = await mediaDevices.getUserMedia(constraint);
    return { status: 'PASSED', message: `${Noun} access works.`, action: null };
  } catch (error) {
    return failure(kind, level, reasonOf(error));
  } finally {
    stream?.getTracks().forEach((track) => {
      track.stop();
    });
  }
}

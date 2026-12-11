import { studentExamStartService } from '@/services/student-exam-start/student-exam-start-service';

import { type NavigatorLike } from './browser';
import { type MediaDevicesLike } from './devices';
import { type ScreenMeasure } from './resolution';

/** The browser features the checks use, behind one interface so tests can supply their own. */
export interface CheckEnvironment {
  readonly navigator: NavigatorLike;
  readonly mediaDevices: MediaDevicesLike | undefined;
  isOnline: () => boolean;
  measureScreen: () => ScreenMeasure;
  /** A monotonic clock in milliseconds. */
  now: () => number;
  /** One tiny round trip to the exam server. */
  ping: (signal?: AbortSignal) => Promise<void>;
  /** The controlled speed test; resolves with the number of bytes received. */
  download: (bytes: number, signal?: AbortSignal) => Promise<number>;
  fullscreen: {
    supported: () => boolean;
    /** Must be called straight from a click. */
    request: () => Promise<void>;
    exit: () => Promise<void>;
    isActive: () => boolean;
    /** Calls back on every `fullscreenchange`; returns the way to stop listening. */
    onChange: (listener: () => void) => () => void;
  };
}

function browserEnvironment(): CheckEnvironment {
  return {
    navigator: navigator,
    mediaDevices:
      typeof navigator.mediaDevices === 'undefined' ? undefined : navigator.mediaDevices,
    isOnline: () => navigator.onLine,
    measureScreen: () => ({
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }),
    now: () => performance.now(),
    ping: (signal) => studentExamStartService.pingConnectivity(signal),
    download: (bytes, signal) => studentExamStartService.downloadSpeedPayload(bytes, signal),
    fullscreen: {
      supported: () => document.fullscreenEnabled,
      request: () => document.documentElement.requestFullscreen(),
      exit: () => (document.fullscreenElement ? document.exitFullscreen() : Promise.resolve()),
      isActive: () => document.fullscreenElement !== null,
      onChange: (listener) => {
        document.addEventListener('fullscreenchange', listener);
        return () => {
          document.removeEventListener('fullscreenchange', listener);
        };
      },
    },
  };
}

/** A single object so a test can replace how the environment is made. */
export const systemCheckEnvironment = { create: browserEnvironment };

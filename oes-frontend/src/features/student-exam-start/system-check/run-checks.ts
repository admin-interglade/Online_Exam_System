import { type TechnicalRequirements } from '@/types/exam-eligibility';

import { evaluateBrowser, readBrowser } from './browser';
import { checkMediaDevice } from './devices';
import { type CheckEnvironment } from './environment';
import { evaluateFullscreen, type FullscreenState } from './fullscreen';
import { evaluateInternet, megabitsPerSecond } from './internet';
import { evaluateResolution } from './resolution';
import { type CheckOutcome, type SystemCheckName } from './types';

/** Round trips used for the latency: the median of three. */
export const LATENCY_SAMPLES = 3;

async function measureInternet(
  environment: CheckEnvironment,
  requirements: TechnicalRequirements,
): Promise<CheckOutcome> {
  const online = environment.isOnline();
  const latencies: number[] = [];
  if (online) {
    // One after the other, so each is a clean round trip.
    for (let attempt = 0; attempt < LATENCY_SAMPLES; attempt += 1) {
      const startedAt = environment.now();
      try {
        await environment.ping();
        latencies.push(environment.now() - startedAt);
      } catch {
        // A failed try simply has no latency.
      }
    }
  }
  let downloadMbps: number | null = null;
  const { speedTest, speedTestBytes } = requirements.internet;
  // The speed test only runs when the exam asks for it, and only if the server is reachable.
  if (speedTest && online && latencies.length > 0) {
    const startedAt = environment.now();
    try {
      const bytes = await environment.download(speedTestBytes);
      downloadMbps = megabitsPerSecond(bytes, environment.now() - startedAt);
    } catch {
      downloadMbps = null;
    }
  }
  return evaluateInternet({ online, latencies, downloadMbps }, requirements.internet);
}

export interface CheckContext {
  /** The student entered fullscreen and the browser confirmed it during this visit. */
  readonly fullscreen: FullscreenState | null;
}

/** Runs one check against the requirements the server sent. */
export async function runCheck(
  check: SystemCheckName,
  environment: CheckEnvironment,
  requirements: TechnicalRequirements,
  context: CheckContext = { fullscreen: null },
): Promise<CheckOutcome> {
  switch (check) {
    case 'BROWSER':
      return evaluateBrowser(readBrowser(environment.navigator), requirements.supportedBrowsers);
    case 'WEBCAM':
      return checkMediaDevice('webcam', requirements.webcam, environment.mediaDevices);
    case 'MICROPHONE':
      return checkMediaDevice('microphone', requirements.microphone, environment.mediaDevices);
    case 'INTERNET':
      return measureInternet(environment, requirements);
    case 'SCREEN_RESOLUTION':
      return evaluateResolution(environment.measureScreen(), requirements.minimumScreen);
    case 'FULLSCREEN': {
      const state: FullscreenState =
        context.fullscreen ?? (environment.fullscreen.supported() ? 'AVAILABLE' : 'UNSUPPORTED');
      return evaluateFullscreen(requirements.fullscreen, state);
    }
  }
}

import { type RequirementLevel } from '@/types/exam-eligibility';

import { type CheckOutcome } from './types';

export type FullscreenState =
  /** The browser does not allow fullscreen. */
  | 'UNSUPPORTED'
  /** Supported, but not tried yet: it can only be tried from a click. */
  | 'AVAILABLE'
  /** The student entered fullscreen and the browser confirmed it. */
  | 'CONFIRMED'
  /** The browser refused the request. */
  | 'BLOCKED';

/** Turns the fullscreen state into a result. A required one is not passed until confirmed. */
export function evaluateFullscreen(level: RequirementLevel, state: FullscreenState): CheckOutcome {
  if (level === 'NOT_REQUIRED') {
    return { status: 'NOT_REQUIRED', message: 'Not required for this exam.', action: null };
  }
  const failed = level === 'REQUIRED' ? 'FAILED' : 'WARNING';
  switch (state) {
    case 'CONFIRMED':
      return { status: 'PASSED', message: 'Fullscreen works.', action: null };
    case 'UNSUPPORTED':
      return {
        status: failed,
        message: 'Your browser does not allow fullscreen.',
        action: 'Use a supported browser, then run the check again.',
      };
    case 'BLOCKED':
      return {
        status: failed,
        message: 'Fullscreen was blocked.',
        action: 'Press "Enter fullscreen" again and allow it when the browser asks.',
      };
    default:
      return level === 'REQUIRED'
        ? {
            status: 'FAILED',
            message: 'Fullscreen has not been tested yet.',
            action: 'Press "Enter fullscreen" to test it.',
          }
        : { status: 'PASSED', message: 'Fullscreen is available.', action: null };
  }
}

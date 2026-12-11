import { type CheckOutcome } from './types';

export interface ScreenMeasure {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
}

export interface MinimumScreen {
  readonly width: number;
  readonly height: number;
}

const size = (width: number, height: number) => `${String(width)}×${String(height)}`;

/**
 * Compares the screen and the browser window with the minimum the exam asks for. A window that
 * is too small only warns, because the student can enlarge it.
 */
export function evaluateResolution(measure: ScreenMeasure, minimum: MinimumScreen): CheckOutcome {
  const needed = size(minimum.width, minimum.height);
  // Both are compared whichever way they are turned (a rotated monitor is still large enough).
  const fits = (width: number, height: number) =>
    Math.max(width, height) >= Math.max(minimum.width, minimum.height) &&
    Math.min(width, height) >= Math.min(minimum.width, minimum.height);
  const screenFits = fits(measure.screenWidth, measure.screenHeight);
  if (!screenFits) {
    return {
      status: 'FAILED',
      message: `Your screen is ${size(measure.screenWidth, measure.screenHeight)}. At least ${needed} is needed.`,
      action: 'Use a computer or a larger screen for this exam.',
    };
  }
  const windowFits = fits(measure.innerWidth, measure.innerHeight);
  if (!windowFits) {
    return {
      status: 'WARNING',
      message: `Your browser window is ${size(measure.innerWidth, measure.innerHeight)}, smaller than ${needed}.`,
      action: 'Enlarge or maximise the browser window, then run the check again.',
      details: { width: measure.innerWidth, height: measure.innerHeight },
    };
  }
  return {
    status: 'PASSED',
    message: `Your screen and window are large enough (${size(measure.innerWidth, measure.innerHeight)}).`,
    action: null,
    details: { width: measure.innerWidth, height: measure.innerHeight },
  };
}

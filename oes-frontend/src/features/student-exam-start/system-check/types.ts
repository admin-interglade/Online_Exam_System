import { type SystemCheckName, type SystemCheckStatus } from '@/types/exam-eligibility';

export type { SystemCheckName, SystemCheckStatus };

/** A small scalar detail reported with a check (browser, version, latency...). */
export type CheckDetail = string | number | boolean;

/** What one finished (or running) check found. The wording is for the student. */
export interface CheckOutcome {
  readonly status: SystemCheckStatus;
  readonly message: string;
  /** What to do when the check did not pass; null when nothing is needed. */
  readonly action: string | null;
  readonly details?: Readonly<Record<string, CheckDetail>>;
}

export interface CheckRow extends CheckOutcome {
  readonly check: SystemCheckName;
}

export const CHECK_TITLES: Readonly<Record<SystemCheckName, string>> = {
  BROWSER: 'Browser',
  WEBCAM: 'Camera',
  MICROPHONE: 'Microphone',
  INTERNET: 'Internet connection',
  SCREEN_RESOLUTION: 'Screen size',
  FULLSCREEN: 'Fullscreen',
};

import { SYSTEM_CHECK_NAMES, type TechnicalRequirements } from '@/types/exam-eligibility';

import { type CheckRow, type SystemCheckName } from './types';

export const CHECK_ORDER: readonly SystemCheckName[] = SYSTEM_CHECK_NAMES;

type Level = 'REQUIRED' | 'OPTIONAL' | 'NOT_REQUIRED';

function levelOf(check: SystemCheckName, requirements: TechnicalRequirements): Level {
  switch (check) {
    case 'WEBCAM':
      return requirements.webcam;
    case 'MICROPHONE':
      return requirements.microphone;
    case 'FULLSCREEN':
      return requirements.fullscreen;
    default:
      // The browser, the connection and the screen are always needed.
      return 'REQUIRED';
  }
}

/** True when the exam cannot be started while this check is not passed. */
export const isMandatory = (check: SystemCheckName, requirements: TechnicalRequirements): boolean =>
  levelOf(check, requirements) === 'REQUIRED';

/** A device or fullscreen that is required must actually be PASSED, not merely warned about. */
const needsFullPass = (check: SystemCheckName): boolean =>
  check === 'WEBCAM' || check === 'MICROPHONE' || check === 'FULLSCREEN';

export interface CheckSummary {
  /** No check is still running. */
  readonly finished: boolean;
  /** Every mandatory check is good enough to continue. */
  readonly canProceed: boolean;
  /** Mandatory checks that stop the student, with their own explanation. */
  readonly blocking: readonly CheckRow[];
  /** Checks that passed with a warning. */
  readonly warnings: readonly CheckRow[];
}

/**
 * Mandatory checks must be PASSED or WARNING (a required camera, microphone or fullscreen must
 * be PASSED); optional checks never stop the student. Nothing proceeds while a check still runs.
 */
export function summarize(
  rows: readonly CheckRow[],
  requirements: TechnicalRequirements,
): CheckSummary {
  const finished =
    rows.length === CHECK_ORDER.length && rows.every((row) => row.status !== 'CHECKING');
  const blocking = rows.filter((row) => {
    if (!isMandatory(row.check, requirements)) return false;
    if (row.status === 'CHECKING') return false;
    const good = needsFullPass(row.check)
      ? row.status === 'PASSED'
      : row.status === 'PASSED' || row.status === 'WARNING';
    return !good;
  });
  return {
    finished,
    canProceed: finished && blocking.length === 0,
    blocking,
    warnings: rows.filter((row) => row.status === 'WARNING'),
  };
}

import { type ApiError } from '@/services/api/api-error';
import { type EligibilityCheck, type ExamEligibility } from '@/types/exam-eligibility';

/** Names for the documented checks. Unknown keys are named from the key itself. */
const CHECK_LABELS: Readonly<Record<string, string>> = {
  registrationFee: 'Registration fee',
  registration: 'Exam registration',
  examFee: 'Exam fee',
  category: 'Category',
  levelProgression: 'Level progression',
  schedule: 'Schedule',
  consent: 'Consent',
  previousAttempt: 'Previous attempts',
  // Start refusals of the identity gate (docs/exam-identity-verification-api.md).
  identityVerification: 'Identity verification',
  idCard: 'ID card',
};

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** `someNewCheck` becomes "Some new check". */
function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words === '' ? 'Check' : capitalize(words);
}

/** What the student can do about a refused check, by the backend's machine code. */
const CODE_HINTS: Readonly<Record<string, string>> = {
  LEVEL_NOT_QUALIFIED: 'Complete and pass the previous level to unlock this exam.',
  LEVEL_RESULT_PENDING: 'Your previous level result must be published first.',
  ELIGIBILITY_EXPIRED: 'Contact the organizer if you think this is a mistake.',
  ELIGIBILITY_REVOKED: 'Contact the organizer to find out why.',
  EXAM_FEE_UNPAID: 'Pay the exam fee, then come back to start.',
};

export const checkHint = (code: string | null): string | null =>
  code === null ? null : (CODE_HINTS[code] ?? null);

export const checkLabel = (key: string): string => CHECK_LABELS[key] ?? humanize(key);

/** `LEVEL_PROGRESSION` (the name used in a refusal's details) becomes `levelProgression`. */
export function fieldToCheckKey(field: string): string {
  const parts = field.toLowerCase().split('_').filter(Boolean);
  return parts.map((part, index) => (index === 0 ? part : capitalize(part))).join('');
}

export const checkStatusText = (passed: boolean): string => (passed ? 'Passed' : 'Not met');

export const failedChecks = (eligibility: ExamEligibility): readonly EligibilityCheck[] =>
  eligibility.checks.filter((check) => !check.passed);

export const attemptSummary = (eligibility: ExamEligibility): string =>
  `Attempt ${String(eligibility.attempt.number)} of ${String(eligibility.attempt.max)}`;

export const modeLabel = (mode: ExamEligibility['mode']): string =>
  mode === 'ONLINE' ? 'Online' : 'In person';

export interface FailureView {
  readonly title: string;
  /** A sentence when there are no per-check reasons. */
  readonly message: string | null;
  /** One entry per refused check, with the backend's own message. */
  readonly reasons: readonly { readonly label: string; readonly message: string }[];
}

/** Shown when the exam blocks phones (docs/exam-device-access-api.md). */
export const MOBILE_EXAM_MESSAGE =
  'This exam is not available on a phone. Please sign in on a tablet, laptop or desktop computer to take it.';

/** What to tell the student when starting was refused or failed. */
export function startFailure(error: ApiError): FailureView {
  if (error.code === 'EXAM_NOT_ELIGIBLE') {
    const reasons = error.fieldErrors
      .filter((item) => item.issue.trim() !== '')
      .map((item) => ({
        label: checkLabel(fieldToCheckKey(item.field)),
        message: item.issue.trim(),
      }));
    return {
      title: 'The exam could not be started',
      message:
        reasons.length === 0
          ? 'The server says you are not eligible to start this exam right now. See the checks below.'
          : null,
      reasons,
    };
  }
  const fail = (title: string, message: string): FailureView => ({ title, message, reasons: [] });
  if (error.code === 'MOBILE_EXAM_NOT_ALLOWED') {
    return fail('This exam cannot be taken on a phone', MOBILE_EXAM_MESSAGE);
  }
  switch (error.kind) {
    case 'unauthorized':
      return fail('Signed out', 'Your session has ended. Sign in again to start the exam.');
    case 'forbidden':
      return fail('Not allowed', 'You do not have permission to start this exam.');
    case 'notFound':
      return fail('Exam not found', 'This exam does not exist or is not available to you.');
    case 'validation':
      return fail('Not started', 'The request was not accepted. Please try again.');
    default:
      return fail('The exam could not be started', `${error.userMessage} Nothing was started.`);
  }
}

export interface ConsentFailureView {
  readonly message: string;
  /** The server refused because the declaration text changed: the new one is being loaded. */
  readonly versionChanged: boolean;
}

const DECLARATION_UPDATED = 'The declaration was updated. Reload the page and read it again.';

/** What to tell the student when recording the declaration failed. */
export function consentFailure(error: ApiError): ConsentFailureView {
  if (error.kind === 'conflict' || error.status === 409) {
    const issue = error.fieldErrors.find((item) => item.field === 'consentVersion')?.issue.trim();
    return { message: issue ? issue : DECLARATION_UPDATED, versionChanged: true };
  }
  const plain = (message: string): ConsentFailureView => ({ message, versionChanged: false });
  switch (error.kind) {
    case 'unauthorized':
      return plain('Your session has ended. Sign in again to record your declaration.');
    case 'forbidden':
      return plain('You cannot record a declaration for this exam.');
    case 'notFound':
      return plain('This exam does not exist or is not available to you.');
    default:
      return plain(`${error.userMessage} Your declaration was not recorded.`);
  }
}

export function loadFailure(error: ApiError): { title: string; message: string; retry: boolean } {
  if (error.kind === 'notFound') {
    return {
      title: 'Exam not found',
      message: 'This exam does not exist, or it is not available to you.',
      retry: false,
    };
  }
  if (error.kind === 'forbidden') {
    return {
      title: 'Not available',
      message: 'You do not have permission to view this exam.',
      retry: false,
    };
  }
  return {
    title: "We couldn't check your eligibility",
    message: 'Check your connection and try again.',
    retry: true,
  };
}

/* ---------- The server's clock ---------- */

/** How far the server's clock is ahead of the browser's, learned from one server instant. */
export function serverOffsetMs(serverTime: string, localNowMs: number): number {
  const server = new Date(serverTime).getTime();
  return Number.isNaN(server) ? 0 : server - localNowMs;
}

export function remainingMs(expiresAt: string, localNowMs: number, offsetMs: number): number {
  const end = new Date(expiresAt).getTime();
  return Number.isNaN(end) ? 0 : end - (localNowMs + offsetMs);
}

/** "44 min 12 sec", or "Time is up". */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return 'Time is up';
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0
    ? `${String(hours)} h ${pad(minutes)} min ${pad(seconds)} sec`
    : `${String(minutes)} min ${pad(seconds)} sec`;
}

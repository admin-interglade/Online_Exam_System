/**
 * Pure rules of exam start eligibility (docs/exam-eligibility-api.md, ADR 0022). No database, no
 * HTTP: every check takes plain facts and returns a result with a user-friendly message that
 * never mentions internals. The service gathers the facts and calls these rules both for
 * `GET /eligibility` and again, inside a transaction, for `POST /start`.
 */

/**
 * The declaration version a student must have accepted. The declaration text belongs to the
 * version (`DECLARATION_TEXT`), so changing the text means changing the version.
 */
export const EXAM_CONSENT_VERSION = '1.0';

/** Every key of `checks`, in the order they are shown and evaluated. */
export const CHECK_KEYS = [
  'registrationFee',
  'registration',
  'examFee',
  'category',
  'levelProgression',
  'schedule',
  'consent',
  'previousAttempt',
] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

/** The name of a failed check in a 403 `EXAM_NOT_ELIGIBLE` response (`details[].field`). */
export const CHECK_NAMES: Readonly<Record<CheckKey, string>> = {
  registrationFee: 'REGISTRATION_FEE',
  registration: 'REGISTRATION',
  examFee: 'EXAM_FEE',
  category: 'CATEGORY',
  levelProgression: 'LEVEL_PROGRESSION',
  schedule: 'SCHEDULE',
  consent: 'CONSENT',
  previousAttempt: 'PREVIOUS_ATTEMPT',
};

export const CHECK_CODES = [
  'FEE_UNPAID',
  'NOT_REGISTERED',
  'REGISTRATION_PENDING',
  'REGISTRATION_CANCELLED',
  'EXAM_FEE_UNPAID',
  'CATEGORY_MISMATCH',
  'LEVEL_NOT_QUALIFIED',
  'LEVEL_RESULT_PENDING',
  'ELIGIBILITY_EXPIRED',
  'ELIGIBILITY_REVOKED',
  'IN_PERSON_EXAM',
  'EXAM_NOT_OPEN',
  'EXAM_CANCELLED',
  'BEFORE_WINDOW',
  'AFTER_WINDOW',
  'WRONG_SLOT',
  'CONSENT_MISSING',
  'ATTEMPT_COMPLETED',
  'REATTEMPT_FEE_UNPAID',
] as const;
export type CheckCode = (typeof CHECK_CODES)[number];

export interface CheckResult {
  readonly passed: boolean;
  /** Machine code of the failure; null when the check passed. */
  readonly code: CheckCode | null;
  readonly message: string;
}

export type Checks = Readonly<Record<CheckKey, CheckResult>>;

const pass = (message: string): CheckResult => ({ passed: true, code: null, message });
const fail = (code: CheckCode, message: string): CheckResult => ({
  passed: false,
  code,
  message,
});

/** The messages that are not tied to one branch (the failures the ticket words exactly). */
export const MESSAGES = {
  feeFailed: 'Registration fee payment is required before starting this exam.',
  categoryFailed: 'You are not eligible for this exam category.',
  beforeWindow: 'This exam has not started yet. Please start the exam during the scheduled time.',
  afterWindow: 'The exam window has closed.',
  wrongSlot: 'You are not scheduled for the current exam slot.',
  consentFailed: 'Please review and accept the exam consent before starting.',
  attemptCompleted:
    'You have already completed this exam and are not eligible for another attempt.',
  reattemptFee: 'The re-attempt fee must be paid before starting another attempt.',
} as const;

// --- level ---------------------------------------------------------------------------------

/** `Level 1` / `level-1` / `LEVEL_1` become `LEVEL_1`. */
export function levelKey(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
}

export type ExamMode = 'ONLINE' | 'IN_PERSON';

/** Level 3 and above are sat in person: the online engine never starts them. */
export function modeOfLevel(sequence: number): ExamMode {
  return sequence >= 3 ? 'IN_PERSON' : 'ONLINE';
}

// --- registration fee ------------------------------------------------------------------------

/** Only a verified successful payment counts; never pending, failed, abandoned or refunded ones. */
export function isVerifiedPayment(status: string): boolean {
  return status === 'SUCCEEDED' || status === 'PARTIALLY_REFUNDED';
}

export function feeCheck(paid: boolean): CheckResult {
  return paid ? pass('Registration fee is paid.') : fail('FEE_UNPAID', MESSAGES.feeFailed);
}

// --- registration for the exam ----------------------------------------------------------------

export type RegistrationStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';

export function registrationCheck(status: RegistrationStatus | null): CheckResult {
  switch (status) {
    case 'CONFIRMED':
      return pass('You are registered for this exam.');
    case 'PENDING_PAYMENT':
      return fail('REGISTRATION_PENDING', 'Your exam registration is not confirmed yet.');
    case 'CANCELLED':
      return fail('REGISTRATION_CANCELLED', 'Your exam registration was cancelled.');
    default:
      return fail('NOT_REGISTERED', 'You are not registered for this exam.');
  }
}

// --- category ---------------------------------------------------------------------------------

export function categoryCheck(input: {
  studentCategoryId: string | null;
  categoryStatus: 'ASSIGNED' | 'PENDING_REVIEW';
  examCategoryId: string;
}): CheckResult {
  const matches =
    input.studentCategoryId !== null &&
    input.categoryStatus === 'ASSIGNED' &&
    input.studentCategoryId === input.examCategoryId;
  return matches
    ? pass('Student category matches the exam.')
    : fail('CATEGORY_MISMATCH', MESSAGES.categoryFailed);
}

// --- level progression ------------------------------------------------------------------------

export type PrerequisiteState = 'NONE' | 'NOT_QUALIFIED' | 'PENDING' | 'QUALIFIED';

/**
 * The state of the prerequisite level from the student's results of it, newest first. The latest
 * finalized (PUBLISHED) result decides: PASS is QUALIFIED, anything else NOT_QUALIFIED. With only
 * provisional or withheld results the evaluation is not finished (PENDING); with none, NONE.
 */
export function prerequisiteState(
  results: readonly { outcome: string; status: string }[],
): PrerequisiteState {
  const finalized = results.find((result) => result.status === 'PUBLISHED');
  if (finalized) return finalized.outcome === 'PASS' ? 'QUALIFIED' : 'NOT_QUALIFIED';
  return results.length > 0 ? 'PENDING' : 'NONE';
}

/** The student's eligibility record for the exam, as the level check needs it. */
export type EligibilityState = 'ELIGIBLE' | 'USED' | 'EXPIRED' | 'NOT_ELIGIBLE' | 'PENDING';

/**
 * The level check (docs/level-eligibility-api.md, decision 4). A level above the first needs an
 * eligibility record for this very exam (created when the previous level's result was published
 * and qualified, or by an administrator). Without one, the previous level's results only decide
 * the message the student sees.
 */
export function levelCheck(input: {
  sequence: number;
  prerequisite: PrerequisiteState;
  eligibility: EligibilityState | null;
}): CheckResult {
  const { sequence, prerequisite, eligibility } = input;
  if (sequence <= 1) return pass('Student is eligible for this exam level.');
  const previous = sequence - 1;
  if (eligibility === 'EXPIRED') {
    return fail('ELIGIBILITY_EXPIRED', 'Your eligibility for this exam has expired.');
  }
  if (eligibility === 'NOT_ELIGIBLE') {
    return fail(
      'ELIGIBILITY_REVOKED',
      'Your eligibility for this exam was withdrawn. Please contact the organizer.',
    );
  }
  if (eligibility !== 'ELIGIBLE' && eligibility !== 'USED') {
    if (prerequisite === 'PENDING') {
      return fail(
        'LEVEL_RESULT_PENDING',
        `Your Level ${String(previous)} result has not been finalised yet.`,
      );
    }
    return fail(
      'LEVEL_NOT_QUALIFIED',
      sequence === 2
        ? 'You must qualify Level 1 before starting Level 2.'
        : `You must qualify Level ${String(previous)} before appearing for Level ${String(sequence)}.`,
    );
  }
  if (modeOfLevel(sequence) === 'IN_PERSON') {
    return fail(
      'IN_PERSON_EXAM',
      `Level ${String(sequence)} is an in-person exam and cannot be started online.`,
    );
  }
  return pass('Student is eligible for this exam level.');
}

// --- exam fee (level 2 and above) -----------------------------------------------------------

/**
 * An exam of level 2 or higher may charge a fee before the first attempt (`fee_required_for_first_attempt`,
 * a configuration of the exam). Everything else - Level 1, exams without the flag, later attempts
 * (the re-attempt fee has its own check) - owes nothing here.
 */
export function examFeeRequired(input: {
  sequence: number;
  flag: boolean;
  feeAmount: number;
  completedAttempts: number;
  running: boolean;
}): boolean {
  return (
    input.sequence >= 2 &&
    input.flag &&
    input.feeAmount > 0 &&
    input.completedAttempts === 0 &&
    !input.running
  );
}

export function examFeeCheck(input: { required: boolean; paid: boolean }): CheckResult {
  if (!input.required) return pass('No exam fee is due.');
  return input.paid
    ? pass('Exam fee is paid.')
    : fail('EXAM_FEE_UNPAID', 'The exam fee must be paid before starting this exam.');
}

// --- schedule and slot ------------------------------------------------------------------------

export interface SlotWindow {
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly status: 'OPEN' | 'CANCELLED';
}

/**
 * Whether the server time is inside the exam window and, when the exam has slots, inside the
 * student's own slot. The window is [startsAt, endsAt): the end itself is already closed.
 */
export function scheduleCheck(input: {
  examStatus: string;
  startsAt: Date | null;
  endsAt: Date | null;
  now: Date;
  examHasSlots: boolean;
  /** The slot of the student's registration; null when they have none. */
  registrationSlot: SlotWindow | null;
}): CheckResult {
  const { examStatus, startsAt, endsAt, now } = input;
  if (examStatus === 'CANCELLED') return fail('EXAM_CANCELLED', 'This exam has been cancelled.');
  if (examStatus !== 'PUBLISHED' || !startsAt || !endsAt) {
    return fail('EXAM_NOT_OPEN', 'This exam is not open for attempts.');
  }
  if (now.getTime() < startsAt.getTime()) return fail('BEFORE_WINDOW', MESSAGES.beforeWindow);
  if (now.getTime() >= endsAt.getTime()) return fail('AFTER_WINDOW', MESSAGES.afterWindow);
  if (input.examHasSlots) {
    const slot = input.registrationSlot;
    if (
      !slot ||
      slot.status === 'CANCELLED' ||
      now.getTime() < slot.startsAt.getTime() ||
      now.getTime() >= slot.endsAt.getTime()
    ) {
      return fail('WRONG_SLOT', MESSAGES.wrongSlot);
    }
    return pass('Exam is currently within your scheduled slot.');
  }
  return pass('Exam is currently within the scheduled window.');
}

/** The hard deadline of an attempt: the exam duration, capped by the exam window and the slot. */
export function computeExpiresAt(input: {
  now: Date;
  durationMinutes: number;
  examEndsAt: Date;
  slotEndsAt: Date | null;
}): Date {
  const times = [
    input.now.getTime() + input.durationMinutes * 60_000,
    input.examEndsAt.getTime(),
    ...(input.slotEndsAt ? [input.slotEndsAt.getTime()] : []),
  ];
  return new Date(Math.min(...times));
}

// --- consent ----------------------------------------------------------------------------------

export function consentCheck(recorded: boolean): CheckResult {
  return recorded
    ? pass('Exam consent has been recorded.')
    : fail('CONSENT_MISSING', MESSAGES.consentFailed);
}

// --- previous attempts ------------------------------------------------------------------------

export interface AttemptFacts {
  readonly id: string;
  readonly status: string;
  readonly attemptNumber: number;
  readonly startedAt: Date;
  readonly expiresAt: Date;
  readonly submittedAt: Date | null;
}

const COMPLETED_STATUSES: ReadonlySet<string> = new Set([
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
  'DISQUALIFIED',
]);

export interface AttemptSummary {
  /** A sitting still running: in progress and not yet past its deadline. */
  readonly running: AttemptFacts | null;
  /** Attempts that used up a try, counting running ones whose deadline passed. */
  readonly completed: number;
  /** In-progress attempts past their deadline: the server closes them (AUTO_SUBMITTED). */
  readonly expiredIds: readonly string[];
  /** When the latest completed attempt ended; null without one. */
  readonly lastCompletedAt: Date | null;
  /** The number the next attempt would get (never reuses a number, abandoned ones included). */
  readonly nextNumber: number;
}

/**
 * Counts a student's attempts of an exam. SUBMITTED, AUTO_SUBMITTED and DISQUALIFIED are
 * completed; an IN_PROGRESS attempt past its deadline counts as completed (and is closed by the
 * server); ABANDONED attempts do not count.
 */
export function summarizeAttempts(attempts: readonly AttemptFacts[], now: Date): AttemptSummary {
  let running: AttemptFacts | null = null;
  let completed = 0;
  let lastCompletedAt: Date | null = null;
  let highest = 0;
  const expiredIds: string[] = [];
  for (const attempt of attempts) {
    highest = Math.max(highest, attempt.attemptNumber);
    let endedAt: Date | null = null;
    if (COMPLETED_STATUSES.has(attempt.status)) {
      endedAt = attempt.submittedAt ?? attempt.expiresAt;
    } else if (attempt.status === 'IN_PROGRESS') {
      if (attempt.expiresAt.getTime() > now.getTime()) {
        running = attempt;
      } else {
        expiredIds.push(attempt.id);
        endedAt = attempt.expiresAt;
      }
    }
    if (endedAt) {
      completed += 1;
      if (!lastCompletedAt || endedAt.getTime() > lastCompletedAt.getTime()) {
        lastCompletedAt = endedAt;
      }
    }
  }
  return {
    running,
    completed,
    expiredIds,
    lastCompletedAt,
    nextNumber: Math.max(highest, completed) + 1,
  };
}

/** Whether a re-attempt needs a fee: only exams that charge one. */
export function reattemptFeeRequired(feeAmount: number): boolean {
  return feeAmount > 0;
}

/**
 * The previous-attempt check. A running attempt is resumed. A completed attempt blocks another
 * unless `maxAttempts` leaves tries and, for an exam that charges a fee, the re-attempt fee was
 * paid after that attempt ended.
 */
export function attemptsCheck(input: {
  summary: AttemptSummary;
  maxAttempts: number;
  feeRequired: boolean;
  reattemptFeePaid: boolean;
}): CheckResult {
  const { summary } = input;
  if (summary.running) {
    return pass('You have an attempt in progress. You can resume it.');
  }
  if (summary.completed === 0) return pass('No completed attempt exists.');
  if (summary.completed >= input.maxAttempts) {
    return fail('ATTEMPT_COMPLETED', MESSAGES.attemptCompleted);
  }
  if (input.feeRequired && !input.reattemptFeePaid) {
    return fail('REATTEMPT_FEE_UNPAID', MESSAGES.reattemptFee);
  }
  return pass('A re-attempt is available for this exam.');
}

// --- the whole picture ------------------------------------------------------------------------

export function isEligible(checks: Checks): boolean {
  return CHECK_KEYS.every((key) => checks[key].passed);
}

/** `error.details` of a 403 `EXAM_NOT_ELIGIBLE`: one entry per failed check, in check order. */
export function failedDetails(checks: Checks): { field: string; issue: string }[] {
  return CHECK_KEYS.filter((key) => !checks[key].passed).map((key) => ({
    field: CHECK_NAMES[key],
    issue: checks[key].message,
  }));
}

export function failedCodes(checks: Checks): CheckCode[] {
  return CHECK_KEYS.flatMap((key) => {
    const { code } = checks[key];
    return code ? [code] : [];
  });
}

// --- instructions -----------------------------------------------------------------------------

export const DECLARATION_TEXT =
  'I have read and understood the exam instructions and confirm that I am ready to start the examination under the stated rules.';

export const SUBMISSION_RULES: readonly string[] = [
  'The exam is submitted automatically when the time ends.',
  'You cannot change answers after you submit.',
];

export const GENERAL_INSTRUCTIONS: readonly string[] = [
  'Read each question carefully.',
  'Do not refresh or close the browser during the exam.',
  'Keep your internet connection stable until you submit.',
];

export type NavigationModeName = 'FREE' | 'LOCKED_SEQUENTIAL';

export function navigationSummary(mode: NavigationModeName): string {
  return mode === 'LOCKED_SEQUENTIAL'
    ? 'You must answer the sections in order. You cannot return to a section after you leave it.'
    : 'You can move between questions and sections in any order.';
}

/** The lines shown before the general ones: they depend on the marking scheme. */
export function markingInstructions(
  negativeMarking: boolean,
  marksPerWrongAnswer: number | null,
): string[] {
  if (!negativeMarking || marksPerWrongAnswer === null) {
    return ['There is no negative marking: a wrong answer does not lose marks.'];
  }
  return [
    `Negative marking applies: each wrong answer loses ${String(marksPerWrongAnswer)} ${marksPerWrongAnswer === 1 ? 'mark' : 'marks'}.`,
  ];
}

export function proctoringSummary(enabled: boolean): string {
  return enabled
    ? 'Your webcam and microphone must stay on during the exam.'
    : 'This exam is not proctored.';
}

/** The common marks per question of the sections, or null when they differ (or there are none). */
export function commonMarksPerQuestion(marks: readonly number[]): number | null {
  const first = marks[0];
  return first !== undefined && marks.every((value) => value === first) ? first : null;
}

/** pass marks as a percentage of the total (the fallback for an exam without a template). */
export function passPercentage(passMarks: number | null, totalMarks: number): number | null {
  if (passMarks === null || totalMarks <= 0) return null;
  return Math.round((passMarks / totalMarks) * 10_000) / 100;
}

// --- technical requirements -------------------------------------------------------------------

export type RequirementLevel = 'REQUIRED' | 'OPTIONAL' | 'NOT_REQUIRED';

export interface InternetRequirements {
  readonly maxLatencyMs: number;
  readonly warnLatencyMs: number;
  /** null: the download speed is not checked. */
  readonly minDownloadMbps: number | null;
  /** Whether the controlled speed test is requested at all. */
  readonly speedTest: boolean;
  readonly speedTestBytes: number;
}

export interface TechnicalRequirements {
  readonly supportedBrowsers: { name: string; minVersion: number }[];
  readonly minimumScreen: { width: number; height: number };
  readonly webcam: RequirementLevel;
  readonly microphone: RequirementLevel;
  readonly fullscreen: RequirementLevel;
  readonly internet: InternetRequirements;
}

/** What an organization may override (the `exams.system-requirements` setting, every field optional). */
export interface RequirementsOverride {
  readonly supportedBrowsers?: { name: string; minVersion: number }[] | undefined;
  readonly minimumScreen?: { width: number; height: number } | undefined;
  readonly webcam?: RequirementLevel | undefined;
  readonly microphone?: RequirementLevel | undefined;
  readonly fullscreen?: RequirementLevel | undefined;
  readonly internet?:
    | {
        readonly maxLatencyMs?: number | undefined;
        readonly warnLatencyMs?: number | undefined;
        readonly minDownloadMbps?: number | null | undefined;
        readonly speedTest?: boolean | undefined;
        readonly speedTestBytes?: number | undefined;
      }
    | undefined;
}

/** The size of the speed test download is capped (the connectivity endpoint refuses more). */
export const MAX_SPEED_TEST_BYTES = 131_072;

/**
 * The built-in requirements. With proctoring the webcam, microphone and fullscreen are required;
 * without it fullscreen is optional and the camera and microphone are not needed.
 */
export function defaultRequirements(proctoringEnabled: boolean): TechnicalRequirements {
  return {
    supportedBrowsers: [
      { name: 'Chrome', minVersion: 100 },
      { name: 'Edge', minVersion: 100 },
      { name: 'Firefox', minVersion: 100 },
      { name: 'Safari', minVersion: 15 },
    ],
    minimumScreen: { width: 1024, height: 768 },
    webcam: proctoringEnabled ? 'REQUIRED' : 'NOT_REQUIRED',
    microphone: proctoringEnabled ? 'REQUIRED' : 'NOT_REQUIRED',
    fullscreen: proctoringEnabled ? 'REQUIRED' : 'OPTIONAL',
    internet: {
      maxLatencyMs: 800,
      warnLatencyMs: 300,
      minDownloadMbps: 1,
      speedTest: false,
      speedTestBytes: 65_536,
    },
  };
}

/**
 * Merges an organization's override over the defaults, field by field. The result is always
 * consistent: the warning latency never exceeds the failing one and the speed test size never
 * exceeds what the connectivity endpoint serves.
 */
export function mergeRequirements(
  base: TechnicalRequirements,
  override: RequirementsOverride | undefined,
): TechnicalRequirements {
  if (!override) return base;
  const internet = {
    maxLatencyMs: override.internet?.maxLatencyMs ?? base.internet.maxLatencyMs,
    warnLatencyMs: override.internet?.warnLatencyMs ?? base.internet.warnLatencyMs,
    minDownloadMbps:
      override.internet?.minDownloadMbps === undefined
        ? base.internet.minDownloadMbps
        : override.internet.minDownloadMbps,
    speedTest: override.internet?.speedTest ?? base.internet.speedTest,
    speedTestBytes: Math.min(
      override.internet?.speedTestBytes ?? base.internet.speedTestBytes,
      MAX_SPEED_TEST_BYTES,
    ),
  };
  return {
    supportedBrowsers: override.supportedBrowsers ?? base.supportedBrowsers,
    minimumScreen: override.minimumScreen ?? base.minimumScreen,
    webcam: override.webcam ?? base.webcam,
    microphone: override.microphone ?? base.microphone,
    fullscreen: override.fullscreen ?? base.fullscreen,
    internet: {
      ...internet,
      warnLatencyMs: Math.min(internet.warnLatencyMs, internet.maxLatencyMs),
    },
  };
}

// --- system check -----------------------------------------------------------------------------

export const SYSTEM_CHECKS = [
  'BROWSER',
  'WEBCAM',
  'MICROPHONE',
  'INTERNET',
  'SCREEN_RESOLUTION',
  'FULLSCREEN',
] as const;
export type SystemCheckName = (typeof SYSTEM_CHECKS)[number];

/** CHECKING is not stored: only finished results are recorded. */
export const SYSTEM_CHECK_STATUSES = ['PASSED', 'WARNING', 'FAILED', 'NOT_REQUIRED'] as const;
export type SystemCheckStatus = (typeof SYSTEM_CHECK_STATUSES)[number];

export type OverallStatus = 'PASSED' | 'WARNING' | 'FAILED';

/** FAILED when any check failed, else WARNING when any warned, else PASSED (NOT_REQUIRED passes). */
export function overallStatus(results: readonly { status: SystemCheckStatus }[]): OverallStatus {
  if (results.some((result) => result.status === 'FAILED')) return 'FAILED';
  if (results.some((result) => result.status === 'WARNING')) return 'WARNING';
  return 'PASSED';
}

/** A student may record at most this many runs of the checks per exam per hour. */
export const SYSTEM_CHECK_LIMIT_PER_HOUR = 30;

/** The smallest of the sizes a connectivity payload may have, and its default. */
export const CONNECTIVITY_DEFAULT_BYTES = 65_536;

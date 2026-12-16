/**
 * Exam start eligibility (oes-backend docs/exam-eligibility-api.md). The server decides every
 * value here; the browser only displays it.
 */

/** The checks the contract names, in the order they are shown. Other keys are shown after them. */
export const KNOWN_CHECK_KEYS = [
  'registrationFee',
  'registration',
  'examFee',
  'category',
  'levelProgression',
  'schedule',
  'consent',
  'previousAttempt',
] as const;

export type KnownCheckKey = (typeof KNOWN_CHECK_KEYS)[number];

/** One eligibility check. `message` is the backend's own, user-friendly text. */
export interface EligibilityCheck {
  /** The key in the response, e.g. `levelProgression`. */
  readonly key: string;
  readonly passed: boolean;
  /** A machine code such as `LEVEL_NOT_QUALIFIED`; null when the check passed. */
  readonly code: string | null;
  readonly message: string;
}

/** A running attempt the student may resume. */
export interface ExistingAttempt {
  readonly attemptId: string;
  readonly status: string;
  readonly startedAt: string;
  readonly expiresAt: string;
}

export interface AttemptInfo {
  /** The number the next attempt would get. */
  readonly number: number;
  /** Completed attempts so far. */
  readonly used: number;
  readonly max: number;
  readonly existing: ExistingAttempt | null;
}

export type ExamMode = 'ONLINE' | 'IN_PERSON';

export interface ExamEligibility {
  /** True only when the server says every check passed. */
  readonly eligible: boolean;
  readonly examId: string;
  readonly examName: string;
  readonly level: string;
  readonly levelName: string;
  readonly mode: ExamMode;
  readonly consentVersion: string;
  /** The server's clock when it answered, as an ISO instant. */
  readonly serverTime: string;
  readonly attempt: AttemptInfo;
  /** Every check of the response, known ones first in the documented order. */
  readonly checks: readonly EligibilityCheck[];
}

export interface ConsentRecord {
  readonly consentRecorded: boolean;
  readonly consentVersion: string;
  /** The server's instant (the same value as `acceptedAt`). */
  readonly recordedAt: string;
}

/** The attempt the server created (201) or returned again (200, `resumed`). */
export interface StartedAttempt {
  readonly attemptId: string;
  readonly examId: string;
  readonly level: string;
  readonly status: string;
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly attemptNumber: number;
  readonly resumed: boolean;
}

/* ---------- Instructions and system requirements (docs/exam-instructions-api.md) ---------- */

export type RequirementLevel = 'REQUIRED' | 'OPTIONAL' | 'NOT_REQUIRED';

export interface SupportedBrowser {
  readonly name: string;
  readonly minVersion: number;
}

export interface InternetRequirement {
  /** A median round trip above this fails the check. */
  readonly maxLatencyMs: number;
  /** A median round trip above this is a warning. */
  readonly warnLatencyMs: number;
  /** Null: the download speed is not checked. */
  readonly minDownloadMbps: number | null;
  /** Whether the controlled speed test is requested. */
  readonly speedTest: boolean;
  readonly speedTestBytes: number;
}

/** What the browser is checked against. It comes from the server, never from constants. */
export interface TechnicalRequirements {
  readonly supportedBrowsers: readonly SupportedBrowser[];
  readonly minimumScreen: { readonly width: number; readonly height: number };
  readonly webcam: RequirementLevel;
  readonly microphone: RequirementLevel;
  readonly fullscreen: RequirementLevel;
  readonly internet: InternetRequirement;
}

export interface InstructionSection {
  readonly position: number;
  readonly name: string;
  readonly questionCount: number;
  readonly durationMinutes: number | null;
}

/** What the attempt will allow when the connection or the browser is lost. */
export interface ResumePolicy {
  readonly enabled: boolean;
  readonly maxResumes: number;
  readonly allowNewTabResume: boolean;
  readonly allowBrowserRestart: boolean;
}

export interface ExamInstructions {
  readonly examId: string;
  readonly examName: string;
  readonly level: string;
  readonly levelName: string;
  readonly mode: ExamMode;
  /** False when phones cannot start this exam; the server enforces it on start. */
  readonly mobileExamAllowed: boolean;
  readonly durationMinutes: number | null;
  /** Number of sections; 0 when the exam has no template. */
  readonly sections: number;
  readonly totalQuestions: number | null;
  readonly sectionList: readonly InstructionSection[];
  readonly markingScheme: {
    readonly totalMarks: number | null;
    /** The common marks per question, or null when sections differ. */
    readonly marksPerQuestion: number | null;
    readonly negativeMarking: boolean;
    readonly negativeMarksPerWrongAnswer: number | null;
  };
  /** Null when the template sets no passing percentage: then nothing is shown. */
  readonly passingPercentage: number | null;
  readonly navigation: { readonly mode: string; readonly summary: string };
  readonly submissionRules: readonly string[];
  readonly instructions: readonly string[];
  readonly technicalRequirements: TechnicalRequirements;
  readonly proctoring: {
    readonly enabled: boolean;
    readonly summary: string;
    /** The violation limit when the server sends one; the browser shows it, never decides on it. */
    readonly maxViolations: number | null;
  };
  /** Whether the exam must run fullscreen (the same requirement the system check uses). */
  readonly fullscreenRequired: boolean;
  /** Null when the server does not send one (an older backend). */
  readonly resumePolicy: ResumePolicy | null;
  readonly declaration: { readonly version: string; readonly text: string };
  /** The same result as the eligibility endpoint, so one call renders the page. */
  readonly eligibility: ExamEligibility;
}

/* ---------- System check log ---------- */

export const SYSTEM_CHECK_NAMES = [
  'BROWSER',
  'WEBCAM',
  'MICROPHONE',
  'INTERNET',
  'SCREEN_RESOLUTION',
  'FULLSCREEN',
] as const;
export type SystemCheckName = (typeof SYSTEM_CHECK_NAMES)[number];

export type SystemCheckStatus = 'CHECKING' | 'PASSED' | 'WARNING' | 'FAILED' | 'NOT_REQUIRED';

/** What the browser reports to the server about one finished check. */
export interface SystemCheckLogEntry {
  readonly check: SystemCheckName;
  /** Never CHECKING: only finished results are sent. */
  readonly status: Exclude<SystemCheckStatus, 'CHECKING'>;
  readonly message?: string;
  readonly details?: Readonly<Record<string, string | number | boolean>>;
}

export interface SystemCheckLog {
  readonly checkSessionId: string;
  readonly results: readonly SystemCheckLogEntry[];
}

export interface SystemCheckLogged {
  readonly recorded: boolean;
  readonly checkSessionId: string;
  readonly overallStatus: string;
  readonly recordedAt: string;
}

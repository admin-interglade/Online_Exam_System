import { vi } from 'vitest';

import {
  type EligibilityCheck,
  type ExamEligibility,
  type ExamInstructions,
  type StartedAttempt,
  type TechnicalRequirements,
} from '@/types/exam-eligibility';
import { type IdentityVerification } from '@/types/exam-identity';

import { type CheckEnvironment } from './system-check/environment';

/** Fixtures and a fake browser for the tests of this feature. Not used by the app. */

export const EXAM_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const SERVER_TIME = '2026-12-10T09:00:00.000Z';

export const CHECK_ORDER = [
  'registrationFee',
  'registration',
  'category',
  'levelProgression',
  'schedule',
  'consent',
  'previousAttempt',
] as const;

const PASSED_MESSAGES: Readonly<Record<string, string>> = {
  registrationFee: 'Registration fee is paid.',
  registration: 'You are registered for this exam.',
  category: 'Student category matches the exam.',
  levelProgression: 'Student is eligible for this exam level.',
  schedule: 'Exam is currently within the scheduled window.',
  consent: 'Exam consent has been recorded.',
  previousAttempt: 'No completed attempt exists.',
};

export const check = (
  key: string,
  passed = true,
  message = PASSED_MESSAGES[key] ?? 'Done.',
  code: string | null = passed ? null : 'FAILED',
): EligibilityCheck => ({ key, passed, code, message });

export function eligibility(
  overrides: Partial<ExamEligibility> = {},
  failing: Readonly<Record<string, string>> = {},
): ExamEligibility {
  const checks = CHECK_ORDER.map((key) =>
    failing[key] === undefined ? check(key) : check(key, false, failing[key]),
  );
  return {
    eligible: Object.keys(failing).length === 0,
    examId: EXAM_ID,
    examName: 'Level 1 Junior 2027',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    mode: 'ONLINE',
    consentVersion: '1.0',
    serverTime: SERVER_TIME,
    attempt: { number: 1, used: 0, max: 1, existing: null },
    checks,
    ...overrides,
  };
}

export const REQUIREMENTS: TechnicalRequirements = {
  supportedBrowsers: [
    { name: 'Chrome', minVersion: 100 },
    { name: 'Edge', minVersion: 100 },
    { name: 'Firefox', minVersion: 100 },
    { name: 'Safari', minVersion: 15 },
  ],
  minimumScreen: { width: 1024, height: 768 },
  webcam: 'REQUIRED',
  microphone: 'REQUIRED',
  fullscreen: 'NOT_REQUIRED',
  internet: {
    maxLatencyMs: 800,
    warnLatencyMs: 300,
    minDownloadMbps: null,
    speedTest: false,
    speedTestBytes: 65536,
  },
};

export function instructions(overrides: Partial<ExamInstructions> = {}): ExamInstructions {
  return {
    examId: EXAM_ID,
    examName: 'Level 1 Junior 2027',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    mode: 'ONLINE',
    mobileExamAllowed: true,
    durationMinutes: 45,
    sections: 2,
    totalQuestions: 10,
    sectionList: [
      { position: 1, name: 'Arithmetic', questionCount: 5, durationMinutes: null },
      { position: 2, name: 'Logic', questionCount: 5, durationMinutes: 20 },
    ],
    markingScheme: {
      totalMarks: 10,
      marksPerQuestion: 1,
      negativeMarking: true,
      negativeMarksPerWrongAnswer: 0.25,
    },
    passingPercentage: 40,
    navigation: {
      mode: 'FREE',
      summary: 'You can move between questions and sections in any order.',
    },
    submissionRules: ['The exam is submitted automatically when the time ends.'],
    instructions: ['Read each question carefully.', 'Do not refresh the browser.'],
    technicalRequirements: REQUIREMENTS,
    proctoring: {
      enabled: true,
      summary: 'Your webcam and microphone must stay on.',
      maxViolations: null,
    },
    fullscreenRequired: false,
    resumePolicy: null,
    declaration: { version: '1.0', text: 'I have read and understood the exam instructions.' },
    eligibility: eligibility(),
    ...overrides,
  };
}

/** What an exam without a template returns: only the exam row's own values. */
export function minimalInstructions(overrides: Partial<ExamInstructions> = {}): ExamInstructions {
  return instructions({
    sections: 0,
    totalQuestions: null,
    sectionList: [],
    markingScheme: {
      totalMarks: 50,
      marksPerQuestion: null,
      negativeMarking: false,
      negativeMarksPerWrongAnswer: null,
    },
    passingPercentage: null,
    submissionRules: [],
    instructions: [],
    proctoring: { enabled: false, summary: '', maxViolations: null },
    ...overrides,
  });
}

export const STARTED: StartedAttempt = {
  attemptId: 'ATT-1001',
  examId: EXAM_ID,
  level: 'LEVEL_1',
  status: 'IN_PROGRESS',
  startedAt: '2026-12-10T09:00:00.000Z',
  expiresAt: '2026-12-10T09:45:00.000Z',
  attemptNumber: 1,
  resumed: false,
};

export const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export interface FakeEnvironment extends CheckEnvironment {
  /** The tracks that were opened and stopped by the device checks. */
  readonly tracks: { stop: ReturnType<typeof vi.fn> }[];
  /** Pretend the browser fired `fullscreenchange` after the student entered fullscreen. */
  emitFullscreenChange: (active: boolean) => void;
  readonly fullscreenCalls: { request: number; exit: number };
}

export interface FakeOptions {
  userAgent?: string;
  online?: boolean;
  screen?: { screenWidth: number; screenHeight: number; innerWidth: number; innerHeight: number };
  /** Errors by device kind: a `{ name }` to throw from getUserMedia. */
  mediaError?: { video?: string; audio?: string };
  devices?: readonly string[];
  pingMs?: number;
  pingFails?: boolean;
  fullscreenSupported?: boolean;
  fullscreenRequestFails?: boolean;
  downloadBytes?: number;
  downloadMs?: number;
}

/** A browser that behaves as told, with no real devices, network or fullscreen. */
export function fakeEnvironment(options: FakeOptions = {}): FakeEnvironment {
  const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
  const listeners = new Set<() => void>();
  const calls = { request: 0, exit: 0 };
  let active = false;
  let clock = 0;
  const environment: FakeEnvironment = {
    tracks,
    fullscreenCalls: calls,
    emitFullscreenChange: (value) => {
      active = value;
      listeners.forEach((listener) => {
        listener();
      });
    },
    navigator: { userAgent: options.userAgent ?? CHROME_UA },
    mediaDevices: {
      enumerateDevices: () =>
        Promise.resolve(
          (options.devices ?? ['videoinput', 'audioinput']).map((kind) => ({ kind })),
        ),
      getUserMedia: (constraints) => {
        const key = constraints.video ? 'video' : 'audio';
        const failure = options.mediaError?.[key];
        if (failure) return Promise.reject(Object.assign(new Error(failure), { name: failure }));
        const track = { stop: vi.fn() };
        tracks.push(track);
        return Promise.resolve({ getTracks: () => [track] });
      },
    },
    isOnline: () => options.online ?? true,
    measureScreen: () =>
      options.screen ?? {
        screenWidth: 1920,
        screenHeight: 1080,
        innerWidth: 1440,
        innerHeight: 900,
      },
    // Each call advances the clock by the round trip (or the download time) being simulated.
    now: () => clock,
    ping: () => {
      if (options.pingFails) return Promise.reject(new Error('network'));
      clock += options.pingMs ?? 50;
      return Promise.resolve();
    },
    download: () => {
      clock += options.downloadMs ?? 100;
      return Promise.resolve(options.downloadBytes ?? 65536);
    },
    fullscreen: {
      supported: () => options.fullscreenSupported ?? true,
      request: () => {
        calls.request += 1;
        return options.fullscreenRequestFails
          ? Promise.reject(new Error('blocked'))
          : Promise.resolve();
      },
      exit: () => {
        calls.exit += 1;
        active = false;
        return Promise.resolve();
      },
      isActive: () => active,
      onChange: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };
  return environment;
}

/** The server's identity verification: by default required and verified (start allowed). */
export function identityVerification(
  overrides: Partial<IdentityVerification> = {},
): IdentityVerification {
  return {
    examId: EXAM_ID,
    required: true,
    policy: {
      idCard: 'NOT_REQUIRED',
      onMismatch: 'ALLOW_WITH_REVIEW',
      onMissingProfilePhoto: 'ALLOW_WITH_REVIEW',
      onServiceUnavailable: 'ALLOW_WITH_REVIEW',
      maxSubmissions: 5,
    },
    profilePhotoAvailable: true,
    status: 'VERIFIED',
    reason: null,
    message: 'Your identity is verified.',
    faceMatchScore: 0.92,
    reviewStatus: 'NOT_REQUIRED',
    completedAt: SERVER_TIME,
    selfie: { submissions: 1, maxSubmissions: 5, canSubmit: false, lastSubmittedAt: SERVER_TIME },
    idCard: {
      requirement: 'NOT_REQUIRED',
      submitted: false,
      submittedAt: null,
      documentStatus: 'NOT_SUBMITTED',
      canSubmit: false,
    },
    gate: { canStart: true, blockers: [] },
    serverTime: SERVER_TIME,
    ...overrides,
  };
}

/** Before any selfie: the start is blocked by the server's gate. */
export function pendingIdentity(overrides: Partial<IdentityVerification> = {}) {
  return identityVerification({
    status: 'PENDING',
    message: 'Take a selfie so we can confirm you are the registered student.',
    faceMatchScore: null,
    completedAt: null,
    selfie: { submissions: 0, maxSubmissions: 5, canSubmit: true, lastSubmittedAt: null },
    gate: {
      canStart: false,
      blockers: [
        {
          code: 'IDENTITY_NOT_VERIFIED',
          message: 'Take a selfie to verify your identity before you start.',
        },
      ],
    },
    ...overrides,
  });
}

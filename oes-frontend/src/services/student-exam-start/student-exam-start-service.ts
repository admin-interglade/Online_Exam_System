import { http } from '@/services/api/api-client';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { STUDENT_EXAM_START_ENDPOINTS, SYSTEM_HEALTH_ENDPOINTS } from '@/services/endpoints';
import {
  type AttemptInfo,
  type ConsentRecord,
  type EligibilityCheck,
  type ExamEligibility,
  type ExamInstructions,
  type ExistingAttempt,
  type InstructionSection,
  KNOWN_CHECK_KEYS,
  type RequirementLevel,
  type ResumePolicy,
  type StartedAttempt,
  type SystemCheckLog,
  type SystemCheckLogged,
  type TechnicalRequirements,
} from '@/types/exam-eligibility';

/** One query for the exam page: the instructions embed the eligibility, so both stay in step. */
export const EXAM_INSTRUCTIONS_QUERY_KEY = ['student', 'exam-instructions'] as const;

export function examInstructionsQueryKey(examId: string) {
  return [...EXAM_INSTRUCTIONS_QUERY_KEY, examId] as const;
}

function readCheck(key: string, value: unknown): EligibilityCheck {
  const raw = record(value);
  const passed = bool(raw.passed);
  return {
    key,
    passed,
    // The code is only for grouping and icons; its absence never breaks the page.
    code: nullableText(raw.code),
    message: text(raw.message),
  };
}

/**
 * Every key of `checks` is kept: the documented ones first in order, then any other key the
 * backend adds (shown generically). A check that is not an object makes the response broken.
 */
function readChecks(value: unknown): EligibilityCheck[] {
  const raw = record(value);
  const entries = Object.entries(raw);
  if (entries.length === 0) throw new ShapeError();
  // Every key is read (an entry that is not a check object breaks the response), then ordered.
  const all = entries.map(([key, item]) => readCheck(key, item));
  const rank = (key: string) => {
    const index = (KNOWN_CHECK_KEYS as readonly string[]).indexOf(key);
    return index === -1 ? KNOWN_CHECK_KEYS.length : index;
  };
  return all
    .map((check, position) => ({ check, position }))
    .sort((a, b) => rank(a.check.key) - rank(b.check.key) || a.position - b.position)
    .map(({ check }) => check);
}

function readExisting(value: unknown): ExistingAttempt | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    attemptId: text(raw.attemptId),
    status: text(raw.status),
    startedAt: text(raw.startedAt),
    expiresAt: text(raw.expiresAt),
  };
}

function readAttemptInfo(value: unknown): AttemptInfo {
  const raw = record(value);
  return {
    number: count(raw.number),
    used: count(raw.used),
    max: count(raw.max),
    existing: readExisting(raw.existing),
  };
}

export function readEligibility(data: unknown): ExamEligibility {
  const raw = record(data);
  const checks = readChecks(raw.checks);
  return {
    // Defensive: "eligible" needs the server's flag AND no failed check in the same response.
    eligible: bool(raw.eligible) && checks.every((check) => check.passed),
    examId: text(raw.examId),
    examName: text(raw.examName),
    level: text(raw.level),
    levelName: text(raw.levelName),
    // Anything but ONLINE is treated as in person: the browser never offers a start for it.
    mode: text(raw.mode) === 'ONLINE' ? 'ONLINE' : 'IN_PERSON',
    consentVersion: text(raw.consentVersion),
    serverTime: text(raw.serverTime),
    attempt: readAttemptInfo(raw.attempt),
    checks,
  };
}

export function parseEligibility(payload: unknown): ExamEligibility {
  return parseEnvelope(payload, 'exam eligibility', readEligibility);
}

/* ---------- Instructions ---------- */

const REQUIREMENT_LEVELS: readonly RequirementLevel[] = ['REQUIRED', 'OPTIONAL', 'NOT_REQUIRED'];

/** A finite number of at least zero (marks can be fractions). */
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new ShapeError();
  return value;
}

const nullableAmount = (value: unknown): number | null =>
  value === null || value === undefined ? null : amount(value);

const nullableCount = (value: unknown): number | null =>
  value === null || value === undefined ? null : count(value);

/** A list of texts; a missing list is empty (the section is then simply not shown). */
function texts(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  return list(value).map(text);
}

function readRequirements(value: unknown): TechnicalRequirements {
  const raw = record(value);
  const screen = record(raw.minimumScreen);
  const internet = record(raw.internet);
  return {
    supportedBrowsers: list(raw.supportedBrowsers).map((item) => {
      const browser = record(item);
      const minVersion = amount(browser.minVersion);
      return { name: text(browser.name), minVersion };
    }),
    minimumScreen: { width: count(screen.width), height: count(screen.height) },
    webcam: oneOf(raw.webcam, REQUIREMENT_LEVELS),
    microphone: oneOf(raw.microphone, REQUIREMENT_LEVELS),
    fullscreen: oneOf(raw.fullscreen, REQUIREMENT_LEVELS),
    internet: {
      maxLatencyMs: count(internet.maxLatencyMs),
      warnLatencyMs: count(internet.warnLatencyMs),
      minDownloadMbps: nullableAmount(internet.minDownloadMbps),
      speedTest: bool(internet.speedTest),
      speedTestBytes: count(internet.speedTestBytes),
    },
  };
}

function readSection(value: unknown): InstructionSection {
  const raw = record(value);
  return {
    position: count(raw.position),
    name: text(raw.name),
    questionCount: count(raw.questionCount),
    durationMinutes: nullableCount(raw.durationMinutes),
  };
}

function readMaxViolations(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return raw.maxViolations === null || raw.maxViolations === undefined
    ? null
    : count(raw.maxViolations);
}

function readResumePolicy(value: unknown): ResumePolicy | null {
  if (value === null || value === undefined) return null;
  const raw = record(value);
  return {
    enabled: bool(raw.enabled),
    maxResumes: count(raw.maxResumes),
    allowNewTabResume: raw.allowNewTabResume === undefined ? true : bool(raw.allowNewTabResume),
    allowBrowserRestart:
      raw.allowBrowserRestart === undefined ? true : bool(raw.allowBrowserRestart),
  };
}

export function parseInstructions(payload: unknown): ExamInstructions {
  return parseEnvelope(payload, 'exam instructions', (data) => {
    const raw = record(data);
    const marking = record(raw.markingScheme);
    const passing = raw.passing === null || raw.passing === undefined ? null : record(raw.passing);
    const navigation = record(raw.navigation);
    const proctoring = record(raw.proctoring);
    const declaration = record(raw.declaration);
    const requirements = readRequirements(raw.technicalRequirements);
    return {
      examId: text(raw.examId),
      examName: text(raw.examName),
      level: text(raw.level),
      levelName: text(raw.levelName),
      mode: text(raw.mode) === 'ONLINE' ? 'ONLINE' : 'IN_PERSON',
      mobileExamAllowed: raw.mobileExamAllowed !== false,
      durationMinutes: nullableCount(raw.durationMinutes),
      sections: count(raw.sections),
      totalQuestions: nullableCount(raw.totalQuestions),
      sectionList:
        raw.sectionList === null || raw.sectionList === undefined
          ? []
          : list(raw.sectionList).map(readSection),
      markingScheme: {
        totalMarks: nullableAmount(marking.totalMarks),
        marksPerQuestion: nullableAmount(marking.marksPerQuestion),
        negativeMarking: bool(marking.negativeMarking),
        negativeMarksPerWrongAnswer: nullableAmount(marking.negativeMarksPerWrongAnswer),
      },
      passingPercentage: passing === null ? null : nullableAmount(passing.overallPercentage),
      navigation: { mode: text(navigation.mode), summary: text(navigation.summary) },
      submissionRules: texts(raw.submissionRules),
      instructions: texts(raw.instructions),
      technicalRequirements: requirements,
      proctoring: {
        enabled: bool(proctoring.enabled),
        summary: nullableText(proctoring.summary) ?? '',
        maxViolations: readMaxViolations(proctoring.policy),
      },
      fullscreenRequired:
        raw.fullscreenRequired === undefined || raw.fullscreenRequired === null
          ? requirements.fullscreen === 'REQUIRED'
          : bool(raw.fullscreenRequired),
      resumePolicy: readResumePolicy(raw.resumePolicy),
      declaration: { version: text(declaration.version), text: text(declaration.text) },
      eligibility: readEligibility(raw.eligibility),
    };
  });
}

export function parseConsent(payload: unknown): ConsentRecord {
  return parseEnvelope(payload, 'exam consent', (data) => {
    const raw = record(data);
    return {
      consentRecorded: bool(raw.consentRecorded),
      consentVersion: text(raw.consentVersion),
      // Both names hold the same server instant.
      recordedAt: text(raw.recordedAt ?? raw.acceptedAt),
    };
  });
}

export function parseSystemCheckLogged(payload: unknown): SystemCheckLogged {
  return parseEnvelope(payload, 'system check', (data) => {
    const raw = record(data);
    return {
      recorded: bool(raw.recorded),
      checkSessionId: text(raw.checkSessionId),
      overallStatus: text(raw.overallStatus),
      recordedAt: text(raw.recordedAt),
    };
  });
}

export function parseStartedAttempt(payload: unknown): StartedAttempt {
  return parseEnvelope(payload, 'exam attempt', (data) => {
    const raw = record(data);
    return {
      attemptId: text(raw.attemptId),
      examId: text(raw.examId),
      level: text(raw.level),
      status: text(raw.status),
      startedAt: text(raw.startedAt),
      expiresAt: text(raw.expiresAt),
      attemptNumber: count(raw.attemptNumber),
      resumed: bool(raw.resumed),
    };
  });
}

/**
 * Exam start (student). Every call throws ApiError. Consent and start are writes: they are never
 * retried by the client. The server re-checks every rule on start, whatever the page showed.
 */
export const studentExamStartService = {
  async fetchEligibility(examId: string, signal?: AbortSignal): Promise<ExamEligibility> {
    return parseEligibility(
      await http.get<unknown>(STUDENT_EXAM_START_ENDPOINTS.eligibility(examId), { signal }),
    );
  },

  async fetchInstructions(examId: string, signal?: AbortSignal): Promise<ExamInstructions> {
    return parseInstructions(
      await http.get<unknown>(STUDENT_EXAM_START_ENDPOINTS.instructions(examId), { signal }),
    );
  },

  /** Records the declaration of this `version`; the server answers 409 if the text changed. */
  async recordConsent(examId: string, version: string): Promise<ConsentRecord> {
    return parseConsent(
      await http.post<unknown>(STUDENT_EXAM_START_ENDPOINTS.consent(examId), {
        consentAccepted: true,
        consentVersion: version,
      }),
    );
  },

  /** Advisory: the server stores what the browser reported and never uses it to authorize. */
  async logSystemCheck(examId: string, log: SystemCheckLog): Promise<SystemCheckLogged> {
    return parseSystemCheckLogged(
      await http.post<unknown>(STUDENT_EXAM_START_ENDPOINTS.systemCheck(examId), {
        checkSessionId: log.checkSessionId,
        results: log.results,
      }),
    );
  },

  /** One tiny round trip. No session, no refresh handling: a 401 here means nothing. */
  async pingConnectivity(signal?: AbortSignal): Promise<void> {
    await http.get<unknown>(SYSTEM_HEALTH_ENDPOINTS.connectivity, {
      signal,
      skipAuthHandling: true,
    });
  },

  /** The controlled speed test: how many bytes arrived. Only used when the exam asks for it. */
  async downloadSpeedPayload(size: number, signal?: AbortSignal): Promise<number> {
    const body = await http.get<ArrayBuffer>(SYSTEM_HEALTH_ENDPOINTS.connectivityPayload, {
      signal,
      skipAuthHandling: true,
      params: { size },
      responseType: 'arraybuffer',
    });
    return body.byteLength;
  },

  async startExam(examId: string): Promise<StartedAttempt> {
    return parseStartedAttempt(
      await http.post<unknown>(STUDENT_EXAM_START_ENDPOINTS.start(examId), {
        consentConfirmed: true,
      }),
    );
  },
};

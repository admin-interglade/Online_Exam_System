import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  check,
  EXAM_ID,
  instructions,
  minimalInstructions,
  STARTED,
} from '@/features/student-exam-start/test-support';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';

import {
  parseConsent,
  parseEligibility,
  parseInstructions,
  parseStartedAttempt,
  parseSystemCheckLogged,
  studentExamStartService,
} from './student-exam-start-service';

afterEach(() => {
  vi.restoreAllMocks();
});

const wire = (checks: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
  data: {
    eligible: true,
    examId: EXAM_ID,
    examName: 'Level 1 Junior 2027',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    mode: 'ONLINE',
    consentVersion: '1.0',
    serverTime: '2026-12-10T09:00:00.000Z',
    attempt: { number: 1, used: 0, max: 1, existing: null },
    checks,
    ...overrides,
  },
});

const ALL_PASSED = {
  registrationFee: { passed: true, code: null, message: 'Registration fee is paid.' },
  registration: { passed: true, code: null, message: 'You are registered for this exam.' },
  category: { passed: true, code: null, message: 'Student category matches the exam.' },
  levelProgression: {
    passed: true,
    code: null,
    message: 'Student is eligible for this exam level.',
  },
  schedule: { passed: true, code: null, message: 'Exam is currently within the scheduled window.' },
  consent: { passed: true, code: null, message: 'Exam consent has been recorded.' },
  previousAttempt: { passed: true, code: null, message: 'No completed attempt exists.' },
};

describe('eligibility parser', () => {
  it('reads all seven checks in the documented order, whatever order they arrive in', () => {
    const shuffled = Object.fromEntries(Object.entries(ALL_PASSED).reverse());
    const parsed = parseEligibility(wire(shuffled));
    expect(parsed.checks.map((item) => item.key)).toEqual([
      'registrationFee',
      'registration',
      'category',
      'levelProgression',
      'schedule',
      'consent',
      'previousAttempt',
    ]);
    expect(parsed).toMatchObject({
      eligible: true,
      examName: 'Level 1 Junior 2027',
      mode: 'ONLINE',
      attempt: { number: 1, used: 0, max: 1, existing: null },
    });
  });

  it('keeps a check it does not know, after the known ones, with its own message', () => {
    const parsed = parseEligibility(
      wire({
        ...ALL_PASSED,
        brandNewRule: { passed: false, code: 'X', message: 'A new rule applies.' },
      }),
    );
    expect(parsed.checks.at(-1)).toEqual({
      key: 'brandNewRule',
      passed: false,
      code: 'X',
      message: 'A new rule applies.',
    });
    // Eligible needs the server's flag AND every check passed.
    expect(parsed.eligible).toBe(false);
  });

  it('tolerates extra fields and a missing code', () => {
    const parsed = parseEligibility(
      wire(
        { ...ALL_PASSED, schedule: { passed: true, message: 'In window.', extra: 1 } },
        { surprise: true },
      ),
    );
    expect(parsed.checks.find((item) => item.key === 'schedule')).toMatchObject({
      passed: true,
      code: null,
    });
  });

  it('never trusts the eligible flag over a failed check, and never offers an unknown mode', () => {
    const failing = {
      ...ALL_PASSED,
      consent: { passed: false, code: 'CONSENT_MISSING', message: 'Accept.' },
    };
    expect(parseEligibility(wire(failing, { eligible: true })).eligible).toBe(false);
    expect(parseEligibility(wire(ALL_PASSED, { eligible: false })).eligible).toBe(false);
    expect(parseEligibility(wire(ALL_PASSED, { mode: 'IN_PERSON' })).mode).toBe('IN_PERSON');
    expect(parseEligibility(wire(ALL_PASSED, { mode: 'HYBRID' })).mode).toBe('IN_PERSON');
  });

  it('reads a running attempt', () => {
    const parsed = parseEligibility(
      wire(ALL_PASSED, {
        attempt: {
          number: 1,
          used: 0,
          max: 1,
          existing: {
            attemptId: 'ATT-1',
            status: 'IN_PROGRESS',
            startedAt: '2026-12-10T08:30:00.000Z',
            expiresAt: '2026-12-10T09:15:00.000Z',
          },
        },
      }),
    );
    expect(parsed.attempt.existing).toEqual({
      attemptId: 'ATT-1',
      status: 'IN_PROGRESS',
      startedAt: '2026-12-10T08:30:00.000Z',
      expiresAt: '2026-12-10T09:15:00.000Z',
    });
  });

  it('rejects a broken response instead of guessing', () => {
    expect(() => parseEligibility({ data: { eligible: true } })).toThrow(ApiError);
    expect(() => parseEligibility(wire({}))).toThrow(ApiError);
    expect(() => parseEligibility(wire({ category: 'passed' }))).toThrow(ApiError);
    expect(() => parseEligibility(wire({ category: { passed: 'yes', message: 'x' } }))).toThrow(
      ApiError,
    );
    expect(() =>
      parseEligibility(wire(ALL_PASSED, { attempt: { number: -1, used: 0, max: 1 } })),
    ).toThrow(ApiError);
    expect(() => parseEligibility('nonsense')).toThrow(ApiError);
  });
});

const instructionsWire = (overrides: Record<string, unknown> = {}) => ({
  data: {
    examId: EXAM_ID,
    examName: 'Level 1 Junior 2027',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    mode: 'ONLINE',
    durationMinutes: 45,
    sections: 1,
    totalQuestions: 5,
    sectionList: [{ position: 1, name: 'Arithmetic', questionCount: 5, durationMinutes: null }],
    markingScheme: {
      totalMarks: 5,
      marksPerQuestion: 1,
      negativeMarking: true,
      negativeMarksPerWrongAnswer: 0.25,
    },
    passing: { overallPercentage: 40 },
    navigation: { mode: 'FREE', summary: 'Move freely.' },
    submissionRules: ['Auto-submitted at the end.'],
    instructions: ['Read carefully.'],
    technicalRequirements: {
      supportedBrowsers: [{ name: 'Chrome', minVersion: 100 }],
      minimumScreen: { width: 1024, height: 768 },
      webcam: 'REQUIRED',
      microphone: 'OPTIONAL',
      fullscreen: 'NOT_REQUIRED',
      internet: {
        maxLatencyMs: 800,
        warnLatencyMs: 300,
        minDownloadMbps: 1.5,
        speedTest: true,
        speedTestBytes: 65536,
      },
    },
    proctoring: { enabled: true, summary: 'Keep your webcam on.' },
    declaration: { version: '1.0', text: 'I understand.' },
    eligibility: wire(ALL_PASSED).data,
    ...overrides,
  },
});

describe('instructions parser', () => {
  it('reads everything the server returned, including the embedded eligibility', () => {
    const parsed = parseInstructions(instructionsWire());
    expect(parsed).toMatchObject({
      examName: 'Level 1 Junior 2027',
      durationMinutes: 45,
      sections: 1,
      totalQuestions: 5,
      markingScheme: { negativeMarking: true, negativeMarksPerWrongAnswer: 0.25 },
      passingPercentage: 40,
      navigation: { summary: 'Move freely.' },
      declaration: { version: '1.0', text: 'I understand.' },
      proctoring: { enabled: true, summary: 'Keep your webcam on.' },
    });
    expect(parsed.technicalRequirements).toMatchObject({
      webcam: 'REQUIRED',
      microphone: 'OPTIONAL',
      fullscreen: 'NOT_REQUIRED',
      internet: { minDownloadMbps: 1.5, speedTest: true },
    });
    expect(parsed.sectionList).toHaveLength(1);
    expect(parsed.eligibility.checks).toHaveLength(7);
  });

  it('copes with a minimal response: no template, no passing percentage, no rules', () => {
    const parsed = parseInstructions(
      instructionsWire({
        sections: 0,
        totalQuestions: null,
        sectionList: [],
        passing: { overallPercentage: null },
        submissionRules: undefined,
        instructions: undefined,
        markingScheme: {
          totalMarks: 50,
          marksPerQuestion: null,
          negativeMarking: false,
          negativeMarksPerWrongAnswer: null,
        },
        proctoring: { enabled: false },
      }),
    );
    expect(parsed).toMatchObject({
      sections: 0,
      totalQuestions: null,
      sectionList: [],
      passingPercentage: null,
      submissionRules: [],
      instructions: [],
      proctoring: { enabled: false, summary: '' },
    });
    expect(parseInstructions(instructionsWire({ passing: null })).passingPercentage).toBeNull();
  });

  it('rejects a requirement level it does not know and a missing declaration', () => {
    const bad = instructionsWire();
    (bad.data.technicalRequirements as { webcam: string }).webcam = 'MAYBE';
    expect(() => parseInstructions(bad)).toThrow(ApiError);
    expect(() => parseInstructions(instructionsWire({ declaration: undefined }))).toThrow(ApiError);
    expect(() => parseInstructions(instructionsWire({ eligibility: null }))).toThrow(ApiError);
  });

  it('matches the shape of the fixtures the page tests use', () => {
    expect(instructions().technicalRequirements.webcam).toBe('REQUIRED');
    expect(minimalInstructions().sections).toBe(0);
    expect(check('category').passed).toBe(true);
  });
});

describe('other responses', () => {
  it('reads the consent record, using either name for the server instant', () => {
    expect(
      parseConsent({
        data: { consentRecorded: true, consentVersion: '1.0', recordedAt: '2026-12-10T09:00:00Z' },
      }),
    ).toEqual({ consentRecorded: true, consentVersion: '1.0', recordedAt: '2026-12-10T09:00:00Z' });
    expect(
      parseConsent({
        data: { consentRecorded: true, consentVersion: '1.0', acceptedAt: '2026-12-10T09:00:00Z' },
      }).recordedAt,
    ).toBe('2026-12-10T09:00:00Z');
    expect(() => parseConsent({ data: { consentRecorded: true, consentVersion: '1.0' } })).toThrow(
      ApiError,
    );
  });

  it('reads the attempt the server created', () => {
    expect(parseStartedAttempt({ data: { ...STARTED } })).toEqual(STARTED);
    expect(() => parseStartedAttempt({ data: { ...STARTED, attemptNumber: 'one' } })).toThrow(
      ApiError,
    );
  });

  it('reads the system check receipt', () => {
    expect(
      parseSystemCheckLogged({
        data: {
          recorded: true,
          checkSessionId: 'CHECK-1',
          overallStatus: 'PASSED',
          recordedAt: '2026-12-10T09:00:00Z',
        },
      }),
    ).toMatchObject({ recorded: true, overallStatus: 'PASSED' });
  });
});

describe('service calls', () => {
  it('sends only what the contract names', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue(instructionsWire());
    const post = vi.spyOn(http, 'post');

    await studentExamStartService.fetchInstructions('a/b c');
    expect(get.mock.calls[0]?.[0]).toBe('/student/exams/a%2Fb%20c/instructions');

    post.mockResolvedValueOnce({
      data: { consentRecorded: true, consentVersion: '1.0', recordedAt: '2026-12-10T09:00:00Z' },
    });
    await studentExamStartService.recordConsent(EXAM_ID, '1.0');
    expect(post.mock.calls[0]).toEqual([
      `/student/exams/${EXAM_ID}/consent`,
      { consentAccepted: true, consentVersion: '1.0' },
    ]);

    post.mockResolvedValueOnce({ data: { ...STARTED } });
    await studentExamStartService.startExam(EXAM_ID);
    expect(post.mock.calls[1]).toEqual([
      `/student/exams/${EXAM_ID}/start`,
      { consentConfirmed: true },
    ]);

    post.mockResolvedValueOnce({
      data: {
        recorded: true,
        checkSessionId: 'CHECK-1',
        overallStatus: 'PASSED',
        recordedAt: '2026-12-10T09:00:00Z',
      },
    });
    await studentExamStartService.logSystemCheck(EXAM_ID, {
      checkSessionId: 'CHECK-1',
      results: [
        { check: 'BROWSER', status: 'PASSED', message: 'ok', details: { browser: 'Chrome' } },
      ],
    });
    expect(post.mock.calls[2]).toEqual([
      `/student/exams/${EXAM_ID}/system-check`,
      {
        checkSessionId: 'CHECK-1',
        results: [
          { check: 'BROWSER', status: 'PASSED', message: 'ok', details: { browser: 'Chrome' } },
        ],
      },
    ]);
  });

  it('keeps the connectivity tests away from the session layer and from custom headers', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue({ data: { ok: true } });
    await studentExamStartService.pingConnectivity();
    expect(get.mock.calls[0]?.[0]).toBe('/system/health/connectivity');
    expect(get.mock.calls[0]?.[1]).toMatchObject({ skipAuthHandling: true });
    // A custom header would turn the request into a CORS preflight the server does not allow.
    expect(get.mock.calls[0]?.[1]).not.toHaveProperty('headers');

    get.mockResolvedValueOnce(new ArrayBuffer(65536));
    const bytes = await studentExamStartService.downloadSpeedPayload(65536);
    expect(bytes).toBe(65536);
    expect(get.mock.calls[1]?.[0]).toBe('/system/health/connectivity/payload');
    expect(get.mock.calls[1]?.[1]).toMatchObject({
      skipAuthHandling: true,
      params: { size: 65536 },
      responseType: 'arraybuffer',
    });
  });
});

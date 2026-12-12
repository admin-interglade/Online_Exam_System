import { describe, expect, it } from 'vitest';

import {
  commonMarksPerQuestion,
  defaultRequirements,
  EXAM_CONSENT_VERSION,
  markingInstructions,
  mergeRequirements,
  navigationSummary,
  overallStatus,
  passPercentage,
  proctoringSummary,
} from '../../src/modules/exam-attempts/exam-attempts.rules.js';
import {
  consentBodySchema,
  systemCheckBodySchema,
} from '../../src/modules/exam-attempts/exam-attempts.schemas.js';
import { EXAM_SYSTEM_REQUIREMENTS_SETTING } from '../../src/modules/system-settings/known-settings.js';

describe('declaration version', () => {
  it('is 1.0', () => {
    expect(EXAM_CONSENT_VERSION).toBe('1.0');
  });

  it('accepts an optional version in the consent body and nothing else', () => {
    expect(consentBodySchema.safeParse({ consentAccepted: true }).success).toBe(true);
    expect(
      consentBodySchema.safeParse({ consentAccepted: true, consentVersion: '1.0' }).success,
    ).toBe(true);
    expect(consentBodySchema.safeParse({ consentAccepted: false }).success).toBe(false);
    expect(consentBodySchema.safeParse({ consentAccepted: true, consentVersion: '' }).success).toBe(
      false,
    );
    expect(
      consentBodySchema.safeParse({ consentAccepted: true, acceptedAt: '2020-01-01' }).success,
    ).toBe(false);
  });
});

describe('default technical requirements', () => {
  it('require webcam, microphone and fullscreen only for a proctored exam', () => {
    const proctored = defaultRequirements(true);
    expect([proctored.webcam, proctored.microphone, proctored.fullscreen]).toEqual([
      'REQUIRED',
      'REQUIRED',
      'REQUIRED',
    ]);
    const plain = defaultRequirements(false);
    expect([plain.webcam, plain.microphone, plain.fullscreen]).toEqual([
      'NOT_REQUIRED',
      'NOT_REQUIRED',
      'OPTIONAL',
    ]);
    expect(plain.minimumScreen).toEqual({ width: 1024, height: 768 });
    expect(plain.internet).toEqual({
      maxLatencyMs: 800,
      warnLatencyMs: 300,
      minDownloadMbps: 1,
      speedTest: false,
      speedTestBytes: 65_536,
    });
  });
});

describe('merging an organization override', () => {
  const base = defaultRequirements(true);

  it('keeps the defaults without an override', () => {
    expect(mergeRequirements(base, undefined)).toBe(base);
    expect(mergeRequirements(base, {})).toEqual(base);
  });

  it('replaces only the fields that are given', () => {
    const merged = mergeRequirements(base, {
      webcam: 'OPTIONAL',
      supportedBrowsers: [{ name: 'Chrome', minVersion: 120 }],
      internet: { maxLatencyMs: 1200, speedTest: true },
    });
    expect(merged.webcam).toBe('OPTIONAL');
    expect(merged.microphone).toBe('REQUIRED');
    expect(merged.supportedBrowsers).toEqual([{ name: 'Chrome', minVersion: 120 }]);
    expect(merged.minimumScreen).toEqual(base.minimumScreen);
    expect(merged.internet).toEqual({
      ...base.internet,
      maxLatencyMs: 1200,
      speedTest: true,
    });
  });

  it('can switch the download check off with null, and keeps it when omitted', () => {
    expect(
      mergeRequirements(base, { internet: { minDownloadMbps: null } }).internet.minDownloadMbps,
    ).toBeNull();
    expect(
      mergeRequirements(base, { internet: { speedTest: true } }).internet.minDownloadMbps,
    ).toBe(1);
  });

  it('never leaves a warning threshold above the failing one', () => {
    const merged = mergeRequirements(base, {
      internet: { maxLatencyMs: 200, warnLatencyMs: 900 },
    });
    expect(merged.internet).toMatchObject({ maxLatencyMs: 200, warnLatencyMs: 200 });
    // An override of only the failing latency also pulls the default warning down.
    expect(
      mergeRequirements(base, { internet: { maxLatencyMs: 100 } }).internet.warnLatencyMs,
    ).toBe(100);
  });

  it('never allows a speed test larger than the connectivity endpoint serves', () => {
    expect(
      mergeRequirements(base, { internet: { speedTestBytes: 999_999 } }).internet.speedTestBytes,
    ).toBe(131_072);
  });
});

describe('the exams.system-requirements setting', () => {
  const schema = EXAM_SYSTEM_REQUIREMENTS_SETTING.schema;

  it('accepts a partial, strict object', () => {
    expect(schema.safeParse({}).success).toBe(true);
    expect(
      schema.safeParse({
        webcam: 'OPTIONAL',
        minimumScreen: { width: 1280, height: 720 },
        supportedBrowsers: [{ name: 'Chrome', minVersion: 100 }],
        internet: { maxLatencyMs: 500, minDownloadMbps: null, speedTestBytes: 1024 },
      }).success,
    ).toBe(true);
  });

  it('refuses unknown fields and out-of-range values', () => {
    for (const bad of [
      { unknown: 1 },
      { webcam: 'MAYBE' },
      { minimumScreen: { width: 100, height: 768 } },
      { minimumScreen: { width: 1024 } },
      { supportedBrowsers: [] },
      { supportedBrowsers: [{ name: '', minVersion: 1 }] },
      { supportedBrowsers: [{ name: 'Chrome', minVersion: 0 }] },
      { internet: { speedTestBytes: 200_000 } },
      { internet: { maxLatencyMs: 10 } },
      { internet: { extra: true } },
    ]) {
      expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('overall system check status', () => {
  const of = (...statuses: ('PASSED' | 'WARNING' | 'FAILED' | 'NOT_REQUIRED')[]) =>
    overallStatus(statuses.map((status) => ({ status })));

  it('is FAILED when any check failed, else WARNING when any warned, else PASSED', () => {
    expect(of('PASSED', 'PASSED')).toBe('PASSED');
    expect(of('PASSED', 'NOT_REQUIRED')).toBe('PASSED');
    expect(of('NOT_REQUIRED')).toBe('PASSED');
    expect(of('PASSED', 'WARNING')).toBe('WARNING');
    expect(of('WARNING', 'NOT_REQUIRED')).toBe('WARNING');
    expect(of('PASSED', 'FAILED')).toBe('FAILED');
    expect(of('WARNING', 'FAILED', 'PASSED')).toBe('FAILED');
  });
});

describe('system check body validation', () => {
  const valid = {
    checkSessionId: 'CHECK-1001',
    results: [
      {
        check: 'BROWSER',
        status: 'PASSED',
        message: 'Supported browser detected.',
        details: { browser: 'Chrome', version: '156', mobile: false, width: 1920 },
      },
    ],
  };
  const parse = (value: unknown) => systemCheckBodySchema.safeParse(value);

  it('accepts the documented shape', () => {
    expect(parse(valid).success).toBe(true);
    expect(
      parse({ ...valid, results: [{ check: 'FULLSCREEN', status: 'NOT_REQUIRED' }] }).success,
    ).toBe(true);
  });

  it('checks the session id', () => {
    for (const id of ['A'.repeat(8), 'A'.repeat(64), 'abc_DEF-123']) {
      expect(parse({ ...valid, checkSessionId: id }).success, id).toBe(true);
    }
    for (const id of ['A'.repeat(7), 'A'.repeat(65), 'has space1', 'weird!chars', '']) {
      expect(parse({ ...valid, checkSessionId: id }).success, id).toBe(false);
    }
  });

  it('allows only known checks and finished statuses, one result per check', () => {
    const result = (check: string, status = 'PASSED') => ({ check, status });
    expect(parse({ ...valid, results: [result('PRINTER')] }).success).toBe(false);
    expect(parse({ ...valid, results: [result('BROWSER', 'CHECKING')] }).success).toBe(false);
    expect(parse({ ...valid, results: [result('BROWSER', 'OK')] }).success).toBe(false);
    expect(parse({ ...valid, results: [result('BROWSER'), result('BROWSER')] }).success).toBe(
      false,
    );
    expect(parse({ ...valid, results: [] }).success).toBe(false);
    const every = [
      'BROWSER',
      'WEBCAM',
      'MICROPHONE',
      'INTERNET',
      'SCREEN_RESOLUTION',
      'FULLSCREEN',
    ];
    expect(parse({ ...valid, results: every.map((name) => result(name)) }).success).toBe(true);
  });

  it('bounds the message and the details', () => {
    const withResult = (extra: Record<string, unknown>) => ({
      ...valid,
      results: [{ check: 'BROWSER', status: 'PASSED', ...extra }],
    });
    expect(parse(withResult({ message: 'x'.repeat(300) })).success).toBe(true);
    expect(parse(withResult({ message: 'x'.repeat(301) })).success).toBe(false);
    expect(parse(withResult({ details: { a: 'x'.repeat(100) } })).success).toBe(true);
    expect(parse(withResult({ details: { a: 'x'.repeat(101) } })).success).toBe(false);
    expect(parse(withResult({ details: { a: { nested: 1 } } })).success).toBe(false);
    expect(parse(withResult({ details: { a: [1] } })).success).toBe(false);
    expect(parse(withResult({ details: { a: null } })).success).toBe(false);
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${String(i)}`, i]));
    expect(parse(withResult({ details: ten })).success).toBe(true);
    expect(parse(withResult({ details: { ...ten, k10: 10 } })).success).toBe(false);
    // 10 values within the entry limit, but more than 1 KB in total.
    const big = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [`k${String(i)}`, 'y'.repeat(100)]),
    );
    expect(parse(withResult({ details: big })).success).toBe(false);
  });

  it('refuses unknown fields at both levels', () => {
    expect(parse({ ...valid, extra: 1 }).success).toBe(false);
    expect(
      parse({ ...valid, results: [{ check: 'BROWSER', status: 'PASSED', extra: 1 }] }).success,
    ).toBe(false);
  });
});

describe('instruction text helpers', () => {
  it('describes the navigation, marking and proctoring', () => {
    expect(navigationSummary('FREE')).toBe(
      'You can move between questions and sections in any order.',
    );
    expect(navigationSummary('LOCKED_SEQUENTIAL')).toMatch(/in order/);
    expect(markingInstructions(false, null)).toEqual([
      'There is no negative marking: a wrong answer does not lose marks.',
    ]);
    expect(markingInstructions(true, 0.25)).toEqual([
      'Negative marking applies: each wrong answer loses 0.25 marks.',
    ]);
    expect(markingInstructions(true, 1)[0]).toMatch(/loses 1 mark\./);
    expect(proctoringSummary(true)).toMatch(/webcam and microphone/);
    expect(proctoringSummary(false)).toBe('This exam is not proctored.');
  });

  it('finds a common marks value and a pass percentage', () => {
    expect(commonMarksPerQuestion([1, 1, 1])).toBe(1);
    expect(commonMarksPerQuestion([1, 2])).toBeNull();
    expect(commonMarksPerQuestion([])).toBeNull();
    expect(passPercentage(40, 100)).toBe(40);
    expect(passPercentage(7, 9)).toBe(77.78);
    expect(passPercentage(null, 100)).toBeNull();
    expect(passPercentage(10, 0)).toBeNull();
  });
});

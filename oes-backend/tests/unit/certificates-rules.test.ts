import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  certificateTexts,
  renderCertificatePdf,
} from '../../src/modules/certificates/certificate.pdf.js';
import {
  canRevoke,
  certificateFileName,
  certificateTypesFor,
  createLinkToken,
  examCycleOf,
  fillPlaceholders,
  generationBackoffMs,
  linkSigningKey,
  newCertificateNumber,
  newScorecardNumber,
  normalizeCertificateNumber,
  readConfiguration,
  readLinkToken,
  regenerationKind,
  SCORECARD_NUMBER_PATTERN,
  templateConfigurationSchema,
  templateLevelIssue,
  verificationStatus,
} from '../../src/modules/certificates/certificates.rules.js';
import {
  renderScorecardPdf,
  scorecardLines,
} from '../../src/modules/certificates/scorecard.pdf.js';
import { DEFAULT_CERTIFICATE_RULES } from '../../src/modules/system-settings/index.js';

const facts = (over: Partial<Parameters<typeof certificateTypesFor>[0]> = {}) => ({
  levelKey: 'LEVEL_1',
  levelSequence: 1,
  qualificationStatus: 'NOT_QUALIFIED' as const,
  overallRank: 50 as number | null,
  percentile: 40 as number | null,
  ...over,
});

describe('certificate eligibility', () => {
  const rules = DEFAULT_CERTIFICATE_RULES;

  it('gives every participant a participation certificate', () => {
    expect(certificateTypesFor(facts(), rules)).toEqual(['PARTICIPATION']);
  });

  it('adds the qualification certificate of Level 1 and Level 2', () => {
    expect(certificateTypesFor(facts({ qualificationStatus: 'QUALIFIED' }), rules)).toEqual([
      'PARTICIPATION',
      'LEVEL_1_QUALIFIED',
    ]);
    expect(
      certificateTypesFor(
        facts({ levelKey: 'LEVEL_2', levelSequence: 2, qualificationStatus: 'QUALIFIED' }),
        rules,
      ),
    ).toEqual(['PARTICIPATION', 'LEVEL_2_QUALIFIED']);
  });

  it('decides Level 3 winner and merit from rank and percentile', () => {
    const level3 = (overallRank: number | null, percentile: number | null) =>
      certificateTypesFor(
        facts({ levelKey: 'LEVEL_3', levelSequence: 3, overallRank, percentile }),
        rules,
      );
    expect(level3(1, 99)).toEqual(['PARTICIPATION', 'LEVEL_3_WINNER']);
    expect(level3(3, 99)).toEqual(['PARTICIPATION', 'LEVEL_3_WINNER']);
    expect(level3(4, 10)).toEqual(['PARTICIPATION', 'LEVEL_3_MERIT']);
    expect(level3(40, 92)).toEqual(['PARTICIPATION', 'LEVEL_3_MERIT']);
    expect(level3(40, 50)).toEqual(['PARTICIPATION']);
    expect(level3(null, null)).toEqual(['PARTICIPATION']);
  });

  it('follows the organization rules', () => {
    expect(
      certificateTypesFor(facts({ qualificationStatus: 'QUALIFIED' }), {
        ...rules,
        participationLevels: [],
      }),
    ).toEqual(['LEVEL_1_QUALIFIED']);
    expect(
      certificateTypesFor(
        facts({ levelKey: 'LEVEL_3', levelSequence: 3, overallRank: 40, percentile: 99 }),
        {
          ...rules,
          meritMinPercentile: null,
        },
      ),
    ).toEqual(['PARTICIPATION']);
  });
});

describe('numbers and cycles', () => {
  it('makes non-sequential certificate and scorecard numbers', () => {
    const now = new Date('2026-11-15T10:00:00Z');
    const numbers = new Set(Array.from({ length: 200 }, () => newCertificateNumber(now)));
    expect(numbers.size).toBe(200);
    for (const number of numbers) expect(normalizeCertificateNumber(number)).toBe(number);
    expect(newScorecardNumber(now)).toMatch(SCORECARD_NUMBER_PATTERN);
    expect([...numbers][0]).toMatch(/^CERT-2026-/);
  });

  it('normalizes what a person typed and rejects anything else', () => {
    expect(normalizeCertificateNumber(' cert-2026-0123456789 ')).toBe('CERT-2026-0123456789');
    expect(normalizeCertificateNumber('CERT-2026-000123')).toBeNull();
    expect(normalizeCertificateNumber("CERT-2026-01234567' or 1=1")).toBeNull();
  });

  it('labels the academic exam cycle (April to March)', () => {
    expect(examCycleOf(new Date('2026-11-15T10:00:00Z'))).toBe('2026-27');
    expect(examCycleOf(new Date('2027-02-01T10:00:00Z'))).toBe('2026-27');
    expect(examCycleOf(new Date('2026-03-31T20:00:00Z'))).toBe('2026-27'); // 1 April in India
    expect(examCycleOf(null)).toBeNull();
  });

  it('names files after the document number only', () => {
    expect(certificateFileName('CERT-2026-0123456789')).toBe(
      'certificate-CERT-2026-0123456789.pdf',
    );
  });
});

describe('signed download links', () => {
  const key = linkSigningKey('a-cookie-secret-of-at-least-32-characters!');
  const now = new Date('2026-11-15T10:00:00Z');
  const payload = {
    kind: 'certificate' as const,
    id: randomUUID(),
    audience: 'student' as const,
    exp: Math.floor(now.getTime() / 1000) + 300,
  };

  it('accepts a genuine link until it expires', () => {
    const token = createLinkToken(payload, key);
    expect(readLinkToken(token, key, now)).toEqual(payload);
    expect(readLinkToken(token, key, new Date(now.getTime() + 301_000))).toBe('expired');
  });

  it('rejects forged, altered and foreign links', () => {
    const token = createLinkToken(payload, key);
    const [body, signature] = token.split('.') as [string, string];
    const altered = Buffer.from(JSON.stringify({ ...payload, audience: 'admin' })).toString(
      'base64url',
    );
    expect(readLinkToken(`${altered}.${signature}`, key, now)).toBe('invalid');
    expect(readLinkToken(`${body}.x${signature.slice(1)}`, key, now)).toBe('invalid');
    expect(
      readLinkToken(token, linkSigningKey('another-secret-of-at-least-32-characters'), now),
    ).toBe('invalid');
    expect(readLinkToken('garbage', key, now)).toBe('invalid');
  });

  it('never contains a storage key', () => {
    const token = createLinkToken(payload, key);
    expect(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString()).not.toContain('/');
  });
});

describe('templates', () => {
  const base = {
    title: 'Certificate of Merit',
    achievementText: 'has achieved merit in {{examName}}, {{levelName}}.',
    showRank: true,
    showSchool: true,
    showQrCode: true,
  };

  it('fills in defaults and rejects unknown placeholders', () => {
    const parsed = templateConfigurationSchema.parse(base);
    expect(parsed.orientation).toBe('LANDSCAPE');
    expect(parsed.signatories).toEqual([]);
    const bad = templateConfigurationSchema.safeParse({ ...base, achievementText: 'Hi {{email}}' });
    expect(bad.success).toBe(false);
    expect(templateConfigurationSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it('reads a broken stored configuration safely', () => {
    expect(readConfiguration({ nonsense: true }).title).toBe('Certificate');
  });

  it('fills placeholders', () => {
    expect(
      fillPlaceholders('Rank {{rank}} in {{ examName }}', { rank: '2', examName: 'Maths' }),
    ).toBe('Rank 2 in Maths');
    expect(fillPlaceholders('Rank {{rank}} overall', {})).toBe('Rank overall');
  });

  it('ties level-specific types to their level', () => {
    expect(templateLevelIssue('LEVEL_1_QUALIFIED', 'LEVEL_1')).toBeNull();
    expect(templateLevelIssue('LEVEL_3_WINNER', 'LEVEL_1')).toMatch(/LEVEL_3/);
    expect(templateLevelIssue('PARTICIPATION', 'LEVEL_2')).toBeNull();
  });
});

describe('status rules', () => {
  it('allows revoking and regenerating only live certificates', () => {
    expect(canRevoke('ISSUED')).toBe(true);
    expect(canRevoke('REVOKED')).toBe(false);
    expect(canRevoke('SUPERSEDED')).toBe(false);
    expect(regenerationKind('ISSUED')).toBe('NEW_REVISION');
    expect(regenerationKind('GENERATING')).toBe('RETRY');
    expect(regenerationKind('REVOKED')).toBeNull();
  });

  it('maps stored statuses to public verification', () => {
    expect(verificationStatus('ISSUED')).toBe('VALID');
    expect(verificationStatus('REVOKED')).toBe('REVOKED');
    expect(verificationStatus('SUPERSEDED')).toBe('SUPERSEDED');
    expect(verificationStatus('GENERATING')).toBeNull();
  });

  it('backs off failed generation', () => {
    expect(generationBackoffMs(1)).toBe(30_000);
    expect(generationBackoffMs(2)).toBe(60_000);
    expect(generationBackoffMs(20)).toBe(30 * 60_000);
  });
});

describe('documents', () => {
  const snapshot = {
    organizationName: 'Demo Organization',
    studentName: 'Tejas Patil',
    examName: 'Science Olympiad',
    levelKey: 'LEVEL_3',
    levelName: 'Level 3',
    examCycle: '2026-27',
    schoolName: 'Demo School',
    overallRank: 2,
    overallTotal: 120,
    percentile: 99.1,
    publishedAt: '2026-11-15T10:00:00.000Z',
  };
  const input = {
    certificateNumber: 'CERT-2026-0123456789',
    issuedAt: new Date('2026-11-15T10:00:00Z'),
    snapshot,
    configuration: templateConfigurationSchema.parse({
      title: 'Certificate of Excellence',
      achievementText: 'is a winner of {{examName}}, {{levelName}}.',
      rankText: 'Overall rank {{rank}}',
      showRank: true,
      showSchool: false,
      showQrCode: true,
      signatories: [{ name: 'Controller', designation: 'Board' }],
    }),
    verificationUrl: 'https://oes.example.in/verify/CERT-2026-0123456789',
    timeZone: 'Asia/Kolkata',
  };

  it('writes the template texts and honours the switches', () => {
    const texts = certificateTexts(input);
    expect(texts.achievement).toBe('is a winner of Science Olympiad, Level 3.');
    expect(texts.rank).toBe('Overall rank 2');
    expect(texts.school).toBeNull();
    expect(texts.details).toEqual(['Exam cycle 2026-27', 'Issued on 15 November 2026']);
  });

  it('renders the same certificate twice identically', async () => {
    const [first, second] = await Promise.all([
      renderCertificatePdf(input),
      renderCertificatePdf(input),
    ]);
    expect(first.subarray(0, 5).toString()).toBe('%PDF-');
    expect(first.equals(second)).toBe(true);
  });

  it('lists the official scorecard values', async () => {
    const data = {
      scorecardNumber: 'SC-2026-0123456789',
      organizationName: 'Demo Organization',
      exam: {
        name: 'Science Olympiad',
        levelName: 'Level 1',
        examCycle: '2026-27',
        examDate: '2026-10-01T05:00:00Z',
      },
      student: {
        name: 'Tejas Patil',
        rollNumber: null,
        categoryName: 'Junior',
        schoolName: 'Demo School',
      },
      result: {
        totalMarks: 100,
        marksObtained: 78.5,
        percentage: 78.5,
        percentile: 91.4,
        overallRank: 42,
        categoryRank: 12,
        schoolRank: 3,
        totals: { overall: 1200, category: 300, school: 40 },
        qualification: 'Qualified',
        publishedAt: '2026-11-15T10:00:00Z',
      },
      sections: [{ name: 'Maths', maxMarks: 50, marksObtained: 42, percentage: 84 }],
    };
    const lines = scorecardLines(data, 'Asia/Kolkata');
    expect(lines.details).toContainEqual(['School', 'Demo School']);
    expect(lines.details).toContainEqual(['Exam date', '1 October 2026']);
    expect(lines.details.map(([label]) => label)).not.toContain('Roll number');
    expect(lines.summary).toContainEqual(['Overall rank', '#42 of 1200']);
    expect(lines.sections).toEqual([['Maths', '50', '42', '84%']]);
    const pdf = await renderScorecardPdf(data, 'Asia/Kolkata');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

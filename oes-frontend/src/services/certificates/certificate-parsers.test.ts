import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseAdminCertificatePage,
  parseDownloadLink,
  parseScorecard,
  parseStudentCertificates,
  parseTemplateSave,
  parseVerification,
} from './certificate-parsers';
import { adminCertificateParams } from './certificate-service';

const VERIFICATION = {
  valid: true,
  certificateId: 'CERT-2026-0123456789',
  certificateType: 'LEVEL_1_QUALIFIED',
  studentName: 'Tejas Patil',
  examName: 'Science Olympiad',
  examLevel: 'LEVEL_1',
  examCycle: '2026-27',
  issuedAt: '2026-11-15',
  status: 'VALID',
  revokedAt: null,
  supersededBy: null,
};

describe('certificate parsers', () => {
  it('reads the scorecard link (the ticket example shape)', () => {
    expect(
      parseScorecard({
        success: true,
        data: {
          attemptId: 'ATT-10001',
          scorecardId: 'SC-2026-000123',
          level: 'LEVEL_1',
          status: 'AVAILABLE',
          downloadUrl: 'https://secure-storage/temporary-url',
          expiresIn: 300,
        },
      }),
    ).toMatchObject({
      scorecardId: 'SC-2026-000123',
      downloadUrl: 'https://secure-storage/temporary-url',
    });
  });

  it('refuses a download link that is not http(s)', () => {
    expect(() =>
      parseDownloadLink({
        data: { certificateId: 'CERT-1', downloadUrl: 'javascript:alert(1)', expiresIn: 300 },
      }),
    ).toThrow(ApiError);
  });

  it('reads the student list and fills the verification path', () => {
    const [item] = parseStudentCertificates({
      data: [
        {
          certificateId: 'CERT-2026-000123',
          certificateType: 'LEVEL_1_QUALIFIED',
          level: 'LEVEL_1',
          status: 'ISSUED',
          issuedAt: '2026-11-15T10:00:00Z',
        },
      ],
    });
    expect(item).toMatchObject({
      status: 'ISSUED',
      levelName: 'LEVEL_1',
      verificationUrl: '/verify/CERT-2026-000123',
    });
  });

  it('rejects an unknown status rather than guessing', () => {
    expect(() =>
      parseStudentCertificates({
        data: [
          { certificateId: 'C', certificateType: 'PARTICIPATION', level: 'L', status: 'MAYBE' },
        ],
      }),
    ).toThrow(ApiError);
  });

  it('counts only a VALID status as valid', () => {
    expect(parseVerification({ data: VERIFICATION }).valid).toBe(true);
    expect(
      parseVerification({ data: { ...VERIFICATION, status: 'REVOKED', valid: true } }).valid,
    ).toBe(false);
  });

  it('reads a versioned template save', () => {
    const saved = parseTemplateSave({
      data: {
        template: {
          templateId: 't2',
          familyId: 't1',
          name: 'Level 1',
          certificateType: 'LEVEL_1_QUALIFIED',
          level: 'LEVEL_1',
          templateVersion: 2,
          isLatest: true,
          status: 'ACTIVE',
          configuration: {
            title: 'Certificate of Qualification',
            achievementText: 'has qualified.',
            showRank: true,
            showSchool: true,
            showQrCode: true,
          },
          issuedCount: 0,
          createdAt: '2026-11-15T10:00:00Z',
          updatedAt: '2026-11-15T10:00:00Z',
        },
        versioned: true,
        previousVersion: 1,
        deactivated: [],
        message: 'Saved as version 2.',
      },
    });
    expect(saved.versioned).toBe(true);
    expect(saved.template.configuration.signatories).toEqual([]);
    expect(saved.template.configuration.orientation).toBe('LANDSCAPE');
  });

  it('reads the admin page with its pagination', () => {
    const page = parseAdminCertificatePage({
      data: [
        {
          certificateId: 'CERT-2026-0123456789',
          certificateType: 'PARTICIPATION',
          level: 'LEVEL_1',
          levelName: 'Level 1',
          examName: 'Olympiad',
          examCycle: null,
          status: 'GENERATING',
          revision: 1,
          issuedAt: null,
          createdAt: '2026-11-15T10:00:00Z',
          student: { name: 'Asha', schoolName: null },
          generation: {
            status: 'DEAD',
            attempts: 3,
            maxAttempts: 3,
            lastError: 'No template',
            nextRunAt: null,
          },
          outdatedResult: false,
        },
      ],
      meta: { pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 } },
    });
    expect(page.items[0]?.generation?.status).toBe('DEAD');
    expect(page.page.totalItems).toBe(1);
  });

  it('sends only the filters that are set', () => {
    expect(
      adminCertificateParams({
        q: '  asha ',
        level: null,
        examCycle: '',
        certificateType: 'LEVEL_3_MERIT',
        status: null,
        failedOnly: true,
        page: 2,
        pageSize: 50,
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      q: 'asha',
      certificateType: 'LEVEL_3_MERIT',
      generation: 'FAILED',
    });
  });
});

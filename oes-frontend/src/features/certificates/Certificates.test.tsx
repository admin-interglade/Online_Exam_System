import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { certificateService } from '@/services/certificates/certificate-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AdminCertificateDetail,
  type CertificateTemplate,
  type StudentCertificate,
} from '@/types/certificates';
import * as download from '@/utils/download';

import {
  DEFAULT_CONFIGURATION,
  downloadErrorText,
  validateReason,
  validateTemplate,
} from './certificate-model';
import { CERTIFICATE_PATHS } from './paths';

vi.setConfig({ testTimeout: 30_000 });

const NUMBER = 'CERT-2026-0123456789';
const LINK = {
  downloadUrl: 'https://api.example.test/api/v1/certificates/files/t',
  expiresIn: 300,
};

const certificate = (over: Partial<StudentCertificate> = {}): StudentCertificate => ({
  certificateId: NUMBER,
  certificateType: 'LEVEL_1_QUALIFIED',
  level: 'LEVEL_1',
  levelName: 'Level 1',
  examName: 'Science Olympiad',
  examCycle: '2026-27',
  status: 'ISSUED',
  issuedAt: '2026-11-15T10:00:00Z',
  verificationUrl: `/verify/${NUMBER}`,
  ...over,
});

async function open(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

function signIn(role: 'STUDENT' | 'ORGANIZATION_ADMIN', permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: `${role}-1`,
      displayName: role === 'STUDENT' ? 'Tejas Patil' : 'Org Admin',
      roles: [role],
      permissions,
      dashboard: role,
    }),
  );
}

beforeEach(() => {
  queryClient.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('certificate model', () => {
  it('validates reasons and templates like the backend', () => {
    expect(validateReason(' a ')).toMatch(/at least/);
    expect(validateReason('Result correction')).toBeUndefined();
    const errors = validateTemplate({
      name: '',
      certificateType: 'LEVEL_3_WINNER',
      level: 'LEVEL_1',
      configuration: {
        ...DEFAULT_CONFIGURATION,
        achievementText: 'Call {{mobile}}',
        accentColor: 'blue',
      },
    });
    expect(Object.keys(errors).sort()).toEqual(['accentColor', 'achievementText', 'level', 'name']);
  });

  it('explains failed downloads from the backend code', () => {
    expect(
      downloadErrorText(new ApiError('conflict', { status: 409, code: 'CERTIFICATE_REVOKED' })),
    ).toMatch(/revoked/);
    expect(downloadErrorText(new ApiError('network'))).toMatch(/connection/);
  });
});

describe('student certificates', () => {
  beforeEach(() => {
    signIn('STUDENT', ['results:read', 'attempts:take', 'exams:read']);
  });

  it('lists the certificates and downloads through a fresh signed link', async () => {
    const user = userEvent.setup();
    vi.spyOn(certificateService, 'studentCertificates').mockResolvedValue([
      certificate(),
      certificate({
        certificateId: 'CERT-2026-ABCDEFGHJK',
        certificateType: 'PARTICIPATION',
        status: 'GENERATING',
        issuedAt: null,
      }),
      certificate({
        certificateId: 'CERT-2026-RRRRRRRRRR',
        certificateType: 'LEVEL_2_QUALIFIED',
        status: 'REVOKED',
      }),
    ]);
    const linkSpy = vi.spyOn(certificateService, 'studentDownload').mockResolvedValue(LINK);
    const opened = vi.spyOn(download, 'openDownloadLink').mockImplementation(() => undefined);
    await open(CERTIFICATE_PATHS.student);

    expect(await screen.findByRole('heading', { name: 'My certificates' })).toBeInTheDocument();
    expect(screen.getByText('Being prepared')).toBeInTheDocument();
    expect(screen.getByText('Revoked')).toBeInTheDocument();
    // Only the issued certificate can be downloaded.
    const buttons = screen.getAllByRole('button', { name: /^Download / });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0] as HTMLElement);
    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(LINK.downloadUrl);
    });
    expect(linkSpy).toHaveBeenCalledWith(NUMBER);
    expect(screen.getAllByRole('link', { name: /Verification page/ })[0]).toHaveAttribute(
      'href',
      `/verify/${NUMBER}`,
    );
  });

  it('shows the backend reason when a download is refused', async () => {
    const user = userEvent.setup();
    vi.spyOn(certificateService, 'studentCertificates').mockResolvedValue([certificate()]);
    vi.spyOn(certificateService, 'studentDownload').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'CERTIFICATE_REVOKED' }),
    );
    await open(CERTIFICATE_PATHS.student);
    await user.click(await screen.findByRole('button', { name: /^Download / }));
    expect(
      await screen.findByText(/has been revoked and cannot be downloaded/),
    ).toBeInTheDocument();
  });

  it('says when there are no certificates', async () => {
    vi.spyOn(certificateService, 'studentCertificates').mockResolvedValue([]);
    await open(CERTIFICATE_PATHS.student);
    expect(await screen.findByText('No certificates yet')).toBeInTheDocument();
  });
});

describe('public verification', () => {
  const RESULT = {
    valid: true,
    certificateId: NUMBER,
    certificateType: 'LEVEL_1_QUALIFIED' as const,
    studentName: 'Tejas Patil',
    examName: 'Science Olympiad',
    examLevel: 'LEVEL_1',
    examCycle: '2026-27',
    issuedAt: '2026-11-15',
    status: 'VALID' as const,
    revokedAt: null,
    supersededBy: null,
  };

  it('verifies without a session', async () => {
    const spy = vi.spyOn(certificateService, 'verify').mockResolvedValue(RESULT);
    await open(CERTIFICATE_PATHS.verify(NUMBER.toLowerCase()));
    expect(await screen.findByRole('heading', { name: 'Valid certificate' })).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith(NUMBER, expect.anything());
    expect(screen.getByText('Tejas Patil')).toBeInTheDocument();
    expect(screen.getByText('Level 1')).toBeInTheDocument();
  });

  it('warns about a revoked certificate', async () => {
    vi.spyOn(certificateService, 'verify').mockResolvedValue({
      ...RESULT,
      valid: false,
      status: 'REVOKED',
      revokedAt: '2026-12-01T10:00:00Z',
    });
    await open(CERTIFICATE_PATHS.verify(NUMBER));
    expect(await screen.findByRole('heading', { name: 'Certificate revoked' })).toBeInTheDocument();
  });

  it('says when a number is not found, and verifies another one', async () => {
    const user = userEvent.setup();
    const spy = vi
      .spyOn(certificateService, 'verify')
      .mockRejectedValue(new ApiError('notFound', { status: 404, code: 'CERTIFICATE_NOT_FOUND' }));
    await open(CERTIFICATE_PATHS.verify('CERT-2026-XXXXXXXXXX'));
    expect(
      await screen.findByRole('heading', { name: 'Certificate not found' }),
    ).toBeInTheDocument();
    spy.mockResolvedValue(RESULT);
    const input = screen.getByLabelText('Verify another certificate');
    await user.clear(input);
    await user.type(input, NUMBER);
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('heading', { name: 'Valid certificate' })).toBeInTheDocument();
  });
});

describe('admin certificates', () => {
  const DETAIL: AdminCertificateDetail = {
    certificateId: NUMBER,
    certificateType: 'LEVEL_1_QUALIFIED',
    level: 'LEVEL_1',
    levelName: 'Level 1',
    examName: 'Science Olympiad',
    examCycle: '2026-27',
    status: 'ISSUED',
    revision: 1,
    issuedAt: '2026-11-15T10:00:00Z',
    createdAt: '2026-11-15T09:00:00Z',
    student: { name: 'Asha Rao', schoolName: 'Demo School' },
    generation: {
      status: 'COMPLETED',
      attempts: 1,
      maxAttempts: 3,
      lastError: null,
      nextRunAt: null,
    },
    outdatedResult: false,
    resultVersion: 1,
    template: { templateId: 't1', name: 'Level 1 qualification', templateVersion: 1 },
    revokedAt: null,
    revokedBy: null,
    revocationReason: null,
    supersedes: null,
    supersededBy: null,
    verificationUrl: `/verify/${NUMBER}`,
    downloadUrl: LINK.downloadUrl,
    expiresIn: 300,
    history: [{ event: 'ISSUED', at: '2026-11-15T10:00:00Z', actor: null, reason: null }],
  };

  beforeEach(() => {
    signIn('ORGANIZATION_ADMIN', [
      'certificates:read',
      'certificates:manage',
      'certificate-templates:manage',
    ]);
  });

  it('lists certificates and revokes one with a confirmed reason', async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(certificateService, 'adminCertificates').mockResolvedValue({
      items: [DETAIL],
      page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });
    const revoke = vi
      .spyOn(certificateService, 'revoke')
      .mockResolvedValue({ ...DETAIL, status: 'REVOKED' });
    await open(CERTIFICATE_PATHS.issued);
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: `Actions for ${NUMBER} Asha Rao` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog', { name: `Revoke certificate ${NUMBER}?` });
    await user.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    expect(await within(dialog).findByText(/at least/)).toBeInTheDocument();
    expect(revoke).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/Reason/), 'Result correction');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    await waitFor(() => {
      expect(revoke).toHaveBeenCalledWith(NUMBER, 'Result correction');
    });
    // The list is read again so the status shown is the server's.
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it('downloads from the details page with a freshly read link', async () => {
    const user = userEvent.setup();
    const detailSpy = vi.spyOn(certificateService, 'adminCertificate').mockResolvedValue(DETAIL);
    const opened = vi.spyOn(download, 'openDownloadLink').mockImplementation(() => undefined);
    await open(CERTIFICATE_PATHS.detail(NUMBER));
    await user.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(LINK.downloadUrl);
    });
    expect(detailSpy.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByText('Certificate issued')).toBeInTheDocument();
  });

  it('says a used template is saved as a new version', async () => {
    const user = userEvent.setup();
    const template: CertificateTemplate = {
      templateId: 't1',
      familyId: 't1',
      name: 'Level 1 qualification',
      certificateType: 'LEVEL_1_QUALIFIED',
      level: 'LEVEL_1',
      templateVersion: 1,
      isLatest: true,
      status: 'ACTIVE',
      configuration: DEFAULT_CONFIGURATION,
      issuedCount: 12,
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    };
    vi.spyOn(certificateService, 'templates').mockResolvedValue([template]);
    const update = vi.spyOn(certificateService, 'updateTemplate').mockResolvedValue({
      template: { ...template, templateId: 't2', templateVersion: 2, issuedCount: 0 },
      versioned: true,
      previousVersion: 1,
      deactivated: [],
      message: 'Saved as version 2. Certificates already issued keep version 1.',
    });
    await open(CERTIFICATE_PATHS.templates);
    await user.click(
      await screen.findByRole('button', { name: 'Actions for Level 1 qualification version 1' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit (new version)' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('This version is in use')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save as new version' }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('t1', expect.objectContaining({ templateVersion: 1 }));
    });
  });
});

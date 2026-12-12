import { http } from '@/services/api/api-client';
import {
  ADMIN_CERTIFICATE_ENDPOINTS as ADMIN,
  PUBLIC_CERTIFICATE_ENDPOINTS as PUBLIC,
  STUDENT_CERTIFICATE_ENDPOINTS as STUDENT,
} from '@/services/endpoints';
import {
  type AdminCertificateDetail,
  type AdminCertificatePage,
  type AdminCertificateQuery,
  type CertificateTemplate,
  type CertificateVerification,
  type DownloadLink,
  type RegenerateResult,
  type ScorecardDownload,
  type StudentCertificate,
  type TemplateInput,
  type TemplateSaveResult,
  type TemplateStatus,
} from '@/types/certificates';

import {
  parseAdminCertificateDetail,
  parseAdminCertificatePage,
  parseDownloadLink,
  parseRegenerateResult,
  parseScorecard,
  parseStudentCertificates,
  parseTemplates,
  parseTemplateSave,
  parseVerification,
} from './certificate-parsers';

export const STUDENT_CERTIFICATES_QUERY_KEY = ['student', 'certificates'] as const;
export const CERTIFICATE_VERIFICATION_QUERY_KEY = ['public', 'certificate-verification'] as const;
export const CERTIFICATE_TEMPLATES_QUERY_KEY = ['admin', 'certificate-templates'] as const;
export const ADMIN_CERTIFICATES_QUERY_KEY = ['admin', 'certificates'] as const;

export const adminCertificatesQueryKey = (query: AdminCertificateQuery) =>
  [...ADMIN_CERTIFICATES_QUERY_KEY, 'list', query] as const;
export const adminCertificateQueryKey = (certificateId: string) =>
  [...ADMIN_CERTIFICATES_QUERY_KEY, 'detail', certificateId] as const;

/** Query parameters of the admin list: empty filters are left out. */
export function adminCertificateParams(
  query: AdminCertificateQuery,
): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, pageSize: query.pageSize };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.level) params.level = query.level;
  if (query.examCycle.trim() !== '') params.examCycle = query.examCycle.trim();
  if (query.certificateType) params.certificateType = query.certificateType;
  if (query.status) params.status = query.status;
  if (query.failedOnly) params.generation = 'FAILED';
  return params;
}

/** Certificate calls. Every call throws ApiError; the server alone decides what may be seen. */
export const certificateService = {
  async scorecard(attemptId: string): Promise<ScorecardDownload> {
    return parseScorecard(await http.get<unknown>(STUDENT.scorecard(attemptId)));
  },

  async studentCertificates(signal?: AbortSignal): Promise<readonly StudentCertificate[]> {
    return parseStudentCertificates(await http.get<unknown>(STUDENT.list, { signal }));
  },

  async studentDownload(certificateId: string): Promise<DownloadLink> {
    return parseDownloadLink(await http.get<unknown>(STUDENT.download(certificateId)));
  },

  /** Public: works without a session. */
  async verify(certificateNumber: string, signal?: AbortSignal): Promise<CertificateVerification> {
    return parseVerification(await http.get<unknown>(PUBLIC.verify(certificateNumber), { signal }));
  },

  async templates(
    filter: { includeHistory?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<readonly CertificateTemplate[]> {
    return parseTemplates(
      await http.get<unknown>(ADMIN.templates, {
        signal,
        params: filter.includeHistory ? { includeHistory: 'true' } : undefined,
      }),
    );
  },

  async createTemplate(
    input: TemplateInput & { status: TemplateStatus },
  ): Promise<TemplateSaveResult> {
    return parseTemplateSave(
      await http.post<unknown>(ADMIN.templates, { ...input, templateVersion: 1 }),
    );
  },

  /** `templateVersion` is the version being edited (the server refuses a stale one). */
  async updateTemplate(
    templateId: string,
    input: TemplateInput & { templateVersion: number },
  ): Promise<TemplateSaveResult> {
    return parseTemplateSave(await http.put<unknown>(ADMIN.template(templateId), input));
  },

  async setTemplateStatus(templateId: string, status: TemplateStatus): Promise<TemplateSaveResult> {
    return parseTemplateSave(
      await http.patch<unknown>(ADMIN.templateStatus(templateId), { status }),
    );
  },

  async adminCertificates(
    query: AdminCertificateQuery,
    signal?: AbortSignal,
  ): Promise<AdminCertificatePage> {
    return parseAdminCertificatePage(
      await http.get<unknown>(ADMIN.certificates, {
        signal,
        params: adminCertificateParams(query),
      }),
    );
  },

  async adminCertificate(
    certificateId: string,
    signal?: AbortSignal,
  ): Promise<AdminCertificateDetail> {
    return parseAdminCertificateDetail(
      await http.get<unknown>(ADMIN.certificate(certificateId), { signal }),
    );
  },

  async regenerate(certificateId: string, reason: string): Promise<RegenerateResult> {
    return parseRegenerateResult(
      await http.post<unknown>(ADMIN.regenerate(certificateId), { reason }),
    );
  },

  async revoke(certificateId: string, reason: string): Promise<AdminCertificateDetail> {
    return parseAdminCertificateDetail(
      await http.patch<unknown>(ADMIN.status(certificateId), { status: 'REVOKED', reason }),
    );
  },
};

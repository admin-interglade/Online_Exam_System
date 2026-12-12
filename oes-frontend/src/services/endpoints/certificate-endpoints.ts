/**
 * Scorecards and certificates (CONFIRMED: oes-backend docs/certificates-api.md). Paths are
 * relative to VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is sent.
 * Certificate ids are the public certificate numbers (`CERT-2026-…`).
 */
const id = (value: string) => encodeURIComponent(value);

export const STUDENT_CERTIFICATE_ENDPOINTS = {
  /** GET: a short-lived link to the official scorecard of a published result. */
  scorecard: (attemptId: string) => `/student/exam-attempts/${id(attemptId)}/scorecard`,
  /** GET: the student's own certificates. */
  list: '/student/certificates',
  /** GET: a short-lived link to an issued certificate of the student's own. */
  download: (certificateId: string) => `/student/certificates/${id(certificateId)}/download`,
} as const;

export const PUBLIC_CERTIFICATE_ENDPOINTS = {
  /** GET (no session): VALID / REVOKED / SUPERSEDED; 404 CERTIFICATE_NOT_FOUND. */
  verify: (certificateNumber: string) => `/certificates/verify/${id(certificateNumber)}`,
} as const;

export const ADMIN_CERTIFICATE_ENDPOINTS = {
  /** GET (?certificateType&level&status&includeHistory), POST: templates. */
  templates: '/admin/certificate-templates',
  /** PUT: edit (or version) a template. */
  template: (templateId: string) => `/admin/certificate-templates/${id(templateId)}`,
  /** PATCH { status }: activate or deactivate. */
  templateStatus: (templateId: string) => `/admin/certificate-templates/${id(templateId)}/status`,
  /** GET (?q&level&examCycle&certificateType&status&generation&page&pageSize). */
  certificates: '/admin/certificates',
  /** GET: details, history and a short-lived download link. */
  certificate: (certificateId: string) => `/admin/certificates/${id(certificateId)}`,
  /** POST { reason }: new revision, or retry of a failed generation. */
  regenerate: (certificateId: string) => `/admin/certificates/${id(certificateId)}/regenerate`,
  /** PATCH { status: 'REVOKED', reason }. */
  status: (certificateId: string) => `/admin/certificates/${id(certificateId)}/status`,
} as const;

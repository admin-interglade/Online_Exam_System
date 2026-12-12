/**
 * Scorecards and certificates (CONFIRMED: oes-backend docs/certificates-api.md). Every value is
 * the backend's: eligibility, numbers, PDFs, QR codes and download links are never made here.
 */

export const CERTIFICATE_TYPES = [
  'PARTICIPATION',
  'LEVEL_1_QUALIFIED',
  'LEVEL_2_QUALIFIED',
  'LEVEL_3_WINNER',
  'LEVEL_3_MERIT',
] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

export const CERTIFICATE_STATUSES = ['GENERATING', 'ISSUED', 'REVOKED', 'SUPERSEDED'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export const TEMPLATE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const GENERATION_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD'] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

/** A short-lived link to a PDF. Ask for a new one for every download. */
export interface DownloadLink {
  readonly downloadUrl: string;
  readonly expiresIn: number;
}

export interface ScorecardDownload extends DownloadLink {
  readonly attemptId: string;
  readonly scorecardId: string;
  readonly level: string;
}

export interface StudentCertificate {
  readonly certificateId: string;
  readonly certificateType: CertificateType;
  readonly level: string;
  readonly levelName: string;
  readonly examName: string;
  readonly examCycle: string | null;
  readonly status: CertificateStatus;
  readonly issuedAt: string | null;
  /** App-relative path of the public verification page. */
  readonly verificationUrl: string;
}

export const VERIFICATION_STATUSES = ['VALID', 'REVOKED', 'SUPERSEDED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export interface CertificateVerification {
  readonly valid: boolean;
  readonly certificateId: string;
  readonly certificateType: CertificateType;
  readonly studentName: string;
  readonly examName: string;
  readonly examLevel: string;
  readonly examCycle: string | null;
  readonly issuedAt: string | null;
  readonly status: VerificationStatus;
  readonly revokedAt: string | null;
  readonly supersededBy: string | null;
}

// --- templates -----------------------------------------------------------------------------------

export interface Signatory {
  readonly name: string;
  readonly designation: string;
}

export interface TemplateConfiguration {
  readonly title: string;
  readonly achievementText: string;
  readonly rankText: string;
  readonly showRank: boolean;
  readonly showSchool: boolean;
  readonly showQrCode: boolean;
  readonly signatories: readonly Signatory[];
  readonly footerText: string;
  readonly orientation: 'LANDSCAPE' | 'PORTRAIT';
  readonly accentColor: string;
}

export interface CertificateTemplate {
  readonly templateId: string;
  readonly familyId: string;
  readonly name: string;
  readonly certificateType: CertificateType;
  readonly level: string;
  readonly templateVersion: number;
  readonly isLatest: boolean;
  readonly status: TemplateStatus;
  readonly configuration: TemplateConfiguration;
  readonly issuedCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface TemplateInput {
  readonly name: string;
  readonly certificateType: CertificateType;
  readonly level: string;
  readonly configuration: TemplateConfiguration;
}

export interface TemplateSaveResult {
  readonly template: CertificateTemplate;
  /** true: a new version was created because the edited one had issued certificates. */
  readonly versioned: boolean;
  readonly previousVersion: number | null;
  readonly deactivated: readonly string[];
  readonly message: string;
}

// --- admin certificates --------------------------------------------------------------------------

export interface GenerationInfo {
  readonly status: GenerationStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastError: string | null;
  readonly nextRunAt: string | null;
}

export interface AdminCertificate {
  readonly certificateId: string;
  readonly certificateType: CertificateType;
  readonly level: string;
  readonly levelName: string;
  readonly examName: string;
  readonly examCycle: string | null;
  readonly status: CertificateStatus;
  readonly revision: number;
  readonly issuedAt: string | null;
  readonly createdAt: string;
  readonly student: { readonly name: string; readonly schoolName: string | null };
  readonly generation: GenerationInfo | null;
  readonly outdatedResult: boolean;
}

export interface CertificateHistoryEntry {
  readonly event: string;
  readonly at: string;
  readonly actor: string | null;
  readonly reason: string | null;
}

export interface AdminCertificateDetail extends AdminCertificate {
  readonly resultVersion: number;
  readonly template: {
    readonly templateId: string;
    readonly name: string;
    readonly templateVersion: number;
  } | null;
  readonly revokedAt: string | null;
  readonly revokedBy: string | null;
  readonly revocationReason: string | null;
  readonly supersedes: string | null;
  readonly supersededBy: string | null;
  readonly verificationUrl: string;
  readonly downloadUrl: string | null;
  readonly expiresIn: number | null;
  readonly history: readonly CertificateHistoryEntry[];
}

export interface AdminCertificateQuery {
  readonly q: string;
  readonly level: string | null;
  readonly examCycle: string;
  readonly certificateType: CertificateType | null;
  readonly status: CertificateStatus | null;
  readonly failedOnly: boolean;
  readonly page: number;
  readonly pageSize: number;
}

export interface AdminCertificatePage {
  readonly items: readonly AdminCertificate[];
  readonly page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

export interface RegenerateResult {
  readonly kind: 'NEW_REVISION' | 'RETRY';
  readonly certificateId: string;
  readonly previousCertificateId: string | null;
}

/** The revocation reason: 3 to 500 characters (backend rule). */
export const REASON_MIN = 3;
export const REASON_MAX = 500;

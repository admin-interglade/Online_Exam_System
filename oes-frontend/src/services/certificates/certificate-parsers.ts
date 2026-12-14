import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
  type UnknownRecord,
} from '@/services/api/response-narrowing';
import {
  type AdminCertificate,
  type AdminCertificateDetail,
  type AdminCertificatePage,
  CERTIFICATE_STATUSES,
  CERTIFICATE_TYPES,
  type CertificateTemplate,
  type CertificateVerification,
  type DownloadLink,
  GENERATION_STATUSES,
  type RegenerateResult,
  type ScorecardDownload,
  type StudentCertificate,
  TEMPLATE_STATUSES,
  type TemplateConfiguration,
  type TemplateSaveResult,
  VERIFICATION_STATUSES,
} from '@/types/certificates';

/*
 * Strict readers for docs/certificates-api.md. A missing id, status or link is a broken response
 * and becomes an ApiError: a certificate's state is never guessed.
 */

/** Only http(s) links are followed: anything else would be a broken or hostile response. */
function link(value: unknown): string {
  const raw = text(value);
  if (!/^https?:\/\//i.test(raw)) throw new ShapeError();
  return raw;
}

function readLink(raw: UnknownRecord): DownloadLink {
  return { downloadUrl: link(raw.downloadUrl), expiresIn: count(raw.expiresIn) };
}

const optionalCount = (value: unknown): number | null =>
  value === null || value === undefined ? null : count(value);

const textOr = (value: unknown, fallback: string): string =>
  value === undefined || value === null ? fallback : (nullableText(value) ?? fallback);

export function parseScorecard(payload: unknown): ScorecardDownload {
  return parseEnvelope(payload, 'scorecard', (data) => {
    const raw = record(data);
    if (raw.status !== 'AVAILABLE') throw new ShapeError();
    return {
      attemptId: text(raw.attemptId),
      scorecardId: text(raw.scorecardId),
      level: text(raw.level),
      ...readLink(raw),
    };
  });
}

function readStudentCertificate(value: unknown): StudentCertificate {
  const raw = record(value);
  const certificateId = text(raw.certificateId);
  return {
    certificateId,
    certificateType: oneOf(raw.certificateType, CERTIFICATE_TYPES),
    level: text(raw.level),
    levelName: textOr(raw.levelName, text(raw.level)),
    examName: textOr(raw.examName, ''),
    examCycle: nullableText(raw.examCycle),
    status: oneOf(raw.status, CERTIFICATE_STATUSES),
    issuedAt: nullableText(raw.issuedAt),
    verificationUrl: textOr(raw.verificationUrl, `/verify/${certificateId}`),
  };
}

export function parseStudentCertificates(payload: unknown): readonly StudentCertificate[] {
  return parseEnvelope(payload, 'certificates', (data) => list(data).map(readStudentCertificate));
}

export function parseDownloadLink(payload: unknown): DownloadLink & { certificateId: string } {
  return parseEnvelope(payload, 'certificate download', (data) => {
    const raw = record(data);
    return { certificateId: text(raw.certificateId), ...readLink(raw) };
  });
}

export function parseVerification(payload: unknown): CertificateVerification {
  return parseEnvelope(payload, 'certificate verification', (data) => {
    const raw = record(data);
    const status = oneOf(raw.status, VERIFICATION_STATUSES);
    return {
      // Only a VALID status counts as valid, whatever else the response says.
      valid: bool(raw.valid) && status === 'VALID',
      certificateId: text(raw.certificateId),
      certificateType: oneOf(raw.certificateType, CERTIFICATE_TYPES),
      studentName: text(raw.studentName),
      examName: textOr(raw.examName, ''),
      examLevel: text(raw.examLevel),
      examCycle: nullableText(raw.examCycle),
      issuedAt: nullableText(raw.issuedAt),
      status,
      revokedAt: nullableText(raw.revokedAt),
      supersededBy: nullableText(raw.supersededBy),
    };
  });
}

// --- templates -----------------------------------------------------------------------------------

function readConfiguration(value: unknown): TemplateConfiguration {
  const raw = record(value);
  return {
    title: text(raw.title),
    achievementText: text(raw.achievementText),
    rankText: textOr(raw.rankText, ''),
    showRank: bool(raw.showRank),
    showSchool: bool(raw.showSchool),
    showQrCode: bool(raw.showQrCode),
    signatories: (raw.signatories === undefined ? [] : list(raw.signatories)).map((item) => {
      const signatory = record(item);
      return { name: text(signatory.name), designation: textOr(signatory.designation, '') };
    }),
    footerText: textOr(raw.footerText, ''),
    orientation: raw.orientation === 'PORTRAIT' ? 'PORTRAIT' : 'LANDSCAPE',
    accentColor: textOr(raw.accentColor, '#1F3A8A'),
  };
}

function readTemplate(value: unknown): CertificateTemplate {
  const raw = record(value);
  return {
    templateId: text(raw.templateId),
    familyId: text(raw.familyId),
    name: text(raw.name),
    certificateType: oneOf(raw.certificateType, CERTIFICATE_TYPES),
    level: text(raw.level),
    templateVersion: count(raw.templateVersion),
    isLatest: bool(raw.isLatest),
    status: oneOf(raw.status, TEMPLATE_STATUSES),
    configuration: readConfiguration(raw.configuration),
    issuedCount: count(raw.issuedCount),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

export function parseTemplates(payload: unknown): readonly CertificateTemplate[] {
  return parseEnvelope(payload, 'certificate templates', (data) => list(data).map(readTemplate));
}

export function parseTemplateSave(payload: unknown): TemplateSaveResult {
  return parseEnvelope(payload, 'certificate template', (data) => {
    const raw = record(data);
    return {
      template: readTemplate(raw.template),
      versioned: bool(raw.versioned),
      previousVersion: optionalCount(raw.previousVersion),
      deactivated: list(raw.deactivated ?? []).map(text),
      message: textOr(raw.message, ''),
    };
  });
}

// --- admin certificates --------------------------------------------------------------------------

function readAdminCertificate(value: unknown): AdminCertificate {
  const raw = record(value);
  const student = record(raw.student);
  const generation =
    raw.generation === null || raw.generation === undefined ? null : record(raw.generation);
  return {
    certificateId: text(raw.certificateId),
    certificateType: oneOf(raw.certificateType, CERTIFICATE_TYPES),
    level: text(raw.level),
    levelName: textOr(raw.levelName, text(raw.level)),
    examName: textOr(raw.examName, ''),
    examCycle: nullableText(raw.examCycle),
    status: oneOf(raw.status, CERTIFICATE_STATUSES),
    revision: count(raw.revision),
    issuedAt: nullableText(raw.issuedAt),
    createdAt: text(raw.createdAt),
    student: { name: text(student.name), schoolName: nullableText(student.schoolName) },
    generation: generation
      ? {
          status: oneOf(generation.status, GENERATION_STATUSES),
          attempts: count(generation.attempts),
          maxAttempts: count(generation.maxAttempts),
          lastError: nullableText(generation.lastError),
          nextRunAt: nullableText(generation.nextRunAt),
        }
      : null,
    outdatedResult: raw.outdatedResult === undefined ? false : bool(raw.outdatedResult),
  };
}

export function parseAdminCertificatePage(payload: unknown): AdminCertificatePage {
  return parseEnvelope(payload, 'certificates', (data) => ({
    items: list(data).map(readAdminCertificate),
    page: pageMeta(record(record(record(payload).meta).pagination)),
  }));
}

export function parseAdminCertificateDetail(payload: unknown): AdminCertificateDetail {
  return parseEnvelope(payload, 'certificate', (data) => {
    const raw = record(data);
    const template =
      raw.template === null || raw.template === undefined ? null : record(raw.template);
    const downloadUrl =
      raw.downloadUrl === null || raw.downloadUrl === undefined ? null : link(raw.downloadUrl);
    return {
      ...readAdminCertificate(raw),
      resultVersion: count(raw.resultVersion),
      template: template
        ? {
            templateId: text(template.templateId),
            name: text(template.name),
            templateVersion: count(template.templateVersion),
          }
        : null,
      revokedAt: nullableText(raw.revokedAt),
      revokedBy: nullableText(raw.revokedBy),
      revocationReason: nullableText(raw.revocationReason),
      supersedes: nullableText(raw.supersedes),
      supersededBy: nullableText(raw.supersededBy),
      verificationUrl: text(raw.verificationUrl),
      downloadUrl,
      expiresIn: downloadUrl ? count(raw.expiresIn) : null,
      history: list(raw.history ?? []).map((item) => {
        const entry = record(item);
        return {
          event: text(entry.event),
          at: text(entry.at),
          actor: nullableText(entry.actor),
          reason: nullableText(entry.reason),
        };
      }),
    };
  });
}

export function parseRegenerateResult(payload: unknown): RegenerateResult {
  return parseEnvelope(payload, 'regeneration', (data) => {
    const raw = record(data);
    return {
      kind: oneOf(raw.kind, ['NEW_REVISION', 'RETRY'] as const),
      certificateId: text(raw.certificateId),
      previousCertificateId: nullableText(raw.previousCertificateId),
    };
  });
}

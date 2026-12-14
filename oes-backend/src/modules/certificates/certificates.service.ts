import { createHash } from 'node:crypto';

import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, type PageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import {
  CERTIFICATE_RULES_SETTING,
  type CertificateRules,
  DEFAULT_CERTIFICATE_RULES,
} from '../system-settings/index.js';

import { type CertificateSnapshot, renderCertificatePdf } from './certificate.pdf.js';
import {
  type AdminCertificateRow,
  type CertificateRow,
  CertificatesRepository,
  type PendingEvaluationRow,
  type TemplateRow,
} from './certificates.repository.js';
import {
  canRevoke,
  certificateFileName,
  certificateTypesFor,
  createLinkToken,
  examCycleOf,
  failureText,
  GENERATION_MAX_ATTEMPTS,
  GENERATION_STUCK_MS,
  generationBackoffMs,
  type LinkAudience,
  type LinkKind,
  linkSigningKey,
  newCertificateNumber,
  newScorecardNumber,
  normalizeCertificateNumber,
  readConfiguration,
  readLinkToken,
  regenerationKind,
  scorecardFileName,
  type TemplateConfiguration,
  templateLevelIssue,
  verificationStatus,
} from './certificates.rules.js';
import type {
  AdminCertificateDetailDto,
  AdminCertificateDto,
  AdminListQuery,
  CreateTemplateBody,
  DownloadLinkDto,
  RegenerateResultDto,
  ScorecardDto,
  StudentCertificateDto,
  TemplateDto,
  TemplateListQuery,
  TemplateSaveResultDto,
  UpdateTemplateBody,
  VerificationDto,
} from './certificates.schemas.js';
import type { CertificateType, TemplateStatus } from './certificates.tables.js';
import { renderScorecardPdf } from './scorecard.pdf.js';

/**
 * Scorecards and certificates (docs/certificates-api.md). Eligibility, numbers, PDFs, QR data
 * and download authorization are all decided here; the browser only receives short-lived
 * signed links that never contain a storage key.
 */

/** The published result as the exam-evaluation module serves it (ownership and publication checked). */
export interface PublishedResultView {
  exam: { name: string; level: string; levelName: string; examCycle: string | null };
  student: { name: string; rollNumber: string | null };
  result: {
    totalMarks: number;
    marksObtained: number;
    percentage: number;
    percentile: number | null;
    overallRank: number | null;
    categoryRank: number | null;
    schoolRank: number | null;
    totals: { overall: number | null; category: number | null; school: number | null };
    status: 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING' | 'NOT_ELIGIBLE';
    publishedAt: string | null;
  };
  sections: readonly {
    name: string;
    maxMarks: number;
    marksObtained: number;
    percentage: number;
  }[];
  download: { available: boolean };
}

export interface Logger {
  error(object: unknown, message: string): void;
  warn(object: unknown, message: string): void;
}

export interface CertificatesDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly storage: ObjectStorageProvider;
  readonly settings?: TenantSettingsProvider;
  readonly logger?: Logger;
  /** The published result (exam-evaluation module): checks role, ownership and publication. */
  readonly results: {
    result(principal: Principal, attemptId: string): Promise<PublishedResultView>;
  };
  readonly config: {
    readonly publicApiUrl: string;
    readonly verifyUrl: string;
    readonly linkTtlSeconds: number;
    readonly timeZone: string;
    readonly cookieSecret: string;
  };
  readonly now?: () => Date;
}

export interface StoredFile {
  readonly fileName: string;
  readonly contentType: 'application/pdf';
  readonly body: Uint8Array;
}

const QUALIFICATION_TEXT: Readonly<Record<PublishedResultView['result']['status'], string>> = {
  QUALIFIED: 'Qualified',
  NOT_QUALIFIED: 'Not qualified',
  PENDING: 'Pending',
  NOT_ELIGIBLE: 'Qualified (next level not open)',
};

const SYSTEM_ACTOR = { type: 'system' as const, id: null };
const iso = (at: Date | null) => (at ? at.toISOString() : null);
const sha256 = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');
/** `Level 1` / `level-1` / `LEVEL_1` → `LEVEL_1`. */
const levelKey = (code: string) =>
  code
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

export class CertificatesService {
  private readonly linkKey: Buffer;

  constructor(private readonly deps: CertificatesDeps) {
    this.linkKey = linkSigningKey(deps.config.cookieSecret);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private audit(event: AuditInput): Promise<unknown> {
    return this.deps.audit.record(event);
  }

  private repository(): CertificatesRepository {
    return new CertificatesRepository(this.deps.db);
  }

  // ==========================================================================================
  // Signed links and files
  // ==========================================================================================

  private link(kind: LinkKind, id: string, audience: LinkAudience) {
    const expiresIn = this.deps.config.linkTtlSeconds;
    const exp = Math.floor(this.now().getTime() / 1000) + expiresIn;
    const token = createLinkToken({ kind, id, audience, exp }, this.linkKey);
    return {
      downloadUrl: `${this.deps.config.publicApiUrl}/certificates/files/${token}`,
      expiresIn,
    };
  }

  verificationUrl(number: string): string {
    return `${this.deps.config.verifyUrl}/${encodeURIComponent(number)}`;
  }

  /**
   * `GET /certificates/files/:token`: the PDF behind a signed link. A forged link is a 404, an
   * old one a 410. A student's link stops working the moment the certificate is revoked.
   */
  async file(token: string): Promise<StoredFile> {
    const payload = readLinkToken(token, this.linkKey, this.now());
    if (payload === 'invalid') throw AppError.notFound('file');
    if (payload === 'expired') throw new AppError('DOWNLOAD_LINK_EXPIRED');
    const repository = this.repository();

    if (payload.kind === 'scorecard') {
      const card = await repository.scorecardById(payload.id);
      const stored = card?.storage_key ? await this.deps.storage.getObject(card.storage_key) : null;
      // A lost file is rendered again by the next scorecard request.
      if (!card || !stored) throw AppError.notFound('file');
      return {
        fileName: scorecardFileName(card.scorecard_number),
        contentType: 'application/pdf',
        body: stored.body,
      };
    }

    const certificate = await repository.certificateById(payload.id);
    if (!certificate || certificate.status === 'GENERATING') throw AppError.notFound('file');
    if (payload.audience === 'student') {
      if (certificate.status === 'REVOKED') throw new AppError('CERTIFICATE_REVOKED');
      if (certificate.status !== 'ISSUED') throw new AppError('CERTIFICATE_NOT_ISSUED');
    }
    return {
      fileName: certificateFileName(certificate.certificate_number),
      contentType: 'application/pdf',
      body: await this.certificateBody(certificate),
    };
  }

  /** The stored PDF; a lost file is rendered again from the snapshot and the SAME template version. */
  private async certificateBody(certificate: CertificateRow): Promise<Uint8Array> {
    const stored = certificate.storage_key
      ? await this.deps.storage.getObject(certificate.storage_key)
      : null;
    if (stored) return stored.body;
    if (!certificate.template_id || !certificate.issued_at) throw AppError.notFound('file');
    const repository = this.repository();
    const template = await repository.templateVersion(certificate.template_id);
    if (!template) throw AppError.notFound('file');
    const body = await this.renderCertificate(
      certificate,
      readConfiguration(template.configuration),
      certificate.issued_at,
    );
    const key = certificate.storage_key ?? this.certificateKey(certificate);
    await this.deps.storage.putObject({
      key,
      body,
      contentType: 'application/pdf',
      checksumSha256: sha256(body),
    });
    if (!certificate.storage_key) await repository.setStorageKey(certificate.id, key);
    return body;
  }

  private certificateKey(certificate: CertificateRow): string {
    return `certificates/${certificate.organization_id}/${certificate.id}.pdf`;
  }

  private renderCertificate(
    certificate: CertificateRow,
    configuration: TemplateConfiguration,
    issuedAt: Date,
  ): Promise<Buffer> {
    return renderCertificatePdf({
      certificateNumber: certificate.certificate_number,
      issuedAt,
      snapshot: certificate.snapshot as unknown as CertificateSnapshot,
      configuration,
      verificationUrl: this.verificationUrl(certificate.certificate_number),
      timeZone: this.deps.config.timeZone,
    });
  }

  // ==========================================================================================
  // Student
  // ==========================================================================================

  /**
   * `GET /student/exam-attempts/:attemptId/scorecard`: the official scorecard of a published
   * result, generated once per result version (idempotent) and handed out as a signed link.
   */
  async scorecard(principal: Principal, attemptId: string): Promise<ScorecardDto> {
    // Role, ownership (404) and publication (409 RESULT_NOT_PUBLISHED) are checked here.
    const view = await this.deps.results.result(principal, attemptId);
    if (!view.download.available) throw new AppError('RESULT_DOWNLOAD_UNAVAILABLE');
    const repository = this.repository();
    const facts = await repository.scorecardFacts(attemptId, principal.userId);
    if (!facts) throw new AppError('RESULT_NOT_PUBLISHED');
    const now = this.now();
    const card = await repository.findOrCreateScorecard({
      organizationId: facts.organization_id,
      attemptId,
      studentId: principal.userId,
      evaluationId: facts.evaluation_id,
      resultVersion: facts.evaluation_version,
      number: newScorecardNumber(now),
    });
    const stored = card.storage_key ? await this.deps.storage.getObject(card.storage_key) : null;
    if (!stored) {
      const organizationName = await repository.organizationName(facts.organization_id);
      const body = await renderScorecardPdf(
        {
          scorecardNumber: card.scorecard_number,
          organizationName,
          exam: {
            name: view.exam.name,
            levelName: view.exam.levelName,
            examCycle:
              view.exam.examCycle ?? examCycleOf(facts.exam_starts_at, this.deps.config.timeZone),
            examDate: iso(facts.exam_date),
          },
          student: {
            name: view.student.name,
            rollNumber: view.student.rollNumber,
            categoryName: facts.category_name,
            schoolName: facts.school_name,
          },
          result: {
            ...view.result,
            qualification: QUALIFICATION_TEXT[view.result.status],
          },
          sections: view.sections,
        },
        this.deps.config.timeZone,
      );
      const key = `scorecards/${facts.organization_id}/${card.id}.pdf`;
      await this.deps.storage.putObject({
        key,
        body,
        contentType: 'application/pdf',
        checksumSha256: sha256(body),
      });
      await repository.setScorecardStored(card.id, key, now);
      if (!card.generated_at) {
        await this.audit({
          action: 'certificates.scorecard.generated',
          outcome: 'success',
          resource: { type: 'scorecard', id: card.id },
          metadata: {
            attemptId,
            scorecardNumber: card.scorecard_number,
            resultVersion: card.result_version,
          },
        });
      }
    }
    return {
      attemptId,
      scorecardId: card.scorecard_number,
      level: view.exam.level,
      status: 'AVAILABLE',
      ...this.link('scorecard', card.id, 'student'),
    };
  }

  /** `GET /student/certificates`: the student's own certificates (never someone else's). */
  async studentCertificates(principal: Principal): Promise<StudentCertificateDto[]> {
    const rows = await this.repository().studentCertificates(principal.userId);
    return rows.map((row) => ({
      certificateId: row.certificate_number,
      certificateType: row.certificate_type,
      level: row.exam_level,
      levelName: row.level_name,
      examName: row.exam_title,
      examCycle: row.exam_cycle,
      status: row.status,
      issuedAt: iso(row.issued_at),
      verificationUrl: `/verify/${row.certificate_number}`,
    }));
  }

  /** `GET /student/certificates/:certificateId/download`: owner only, ISSUED only. */
  async studentDownload(principal: Principal, certificateId: string): Promise<DownloadLinkDto> {
    const number = normalizeCertificateNumber(certificateId);
    const certificate = number ? await this.repository().certificateByNumber(number) : undefined;
    // Another student's certificate is a 404: its existence is not revealed.
    if (!certificate || certificate.student_id !== principal.userId) {
      throw new AppError('CERTIFICATE_NOT_FOUND');
    }
    if (certificate.status === 'REVOKED') throw new AppError('CERTIFICATE_REVOKED');
    if (certificate.status !== 'ISSUED') throw new AppError('CERTIFICATE_NOT_ISSUED');
    return {
      certificateId: certificate.certificate_number,
      ...this.link('certificate', certificate.id, 'student'),
    };
  }

  // ==========================================================================================
  // Public verification
  // ==========================================================================================

  /**
   * `GET /certificates/verify/:certificateNumber`: the minimum needed to check a certificate.
   * Certificates still being generated do not exist yet (404 like an unknown number).
   */
  async verify(certificateNumber: string): Promise<VerificationDto> {
    const number = normalizeCertificateNumber(certificateNumber);
    const repository = this.repository();
    const certificate = number ? await repository.certificateByNumber(number) : undefined;
    const status = certificate ? verificationStatus(certificate.status) : null;
    if (!certificate || !status) throw new AppError('CERTIFICATE_NOT_FOUND');
    const snapshot = certificate.snapshot as unknown as CertificateSnapshot;
    return {
      valid: status === 'VALID',
      certificateId: certificate.certificate_number,
      certificateType: certificate.certificate_type,
      studentName: snapshot.studentName,
      examName: snapshot.examName,
      examLevel: certificate.exam_level,
      examCycle: certificate.exam_cycle,
      issuedAt: certificate.issued_at ? certificate.issued_at.toISOString().slice(0, 10) : null,
      status,
      revokedAt: iso(certificate.revoked_at),
      supersededBy:
        status === 'SUPERSEDED' ? await repository.numberOf(certificate.superseded_by_id) : null,
    };
  }

  // ==========================================================================================
  // Issuing (background)
  // ==========================================================================================

  private async rulesOf(organizationId: string): Promise<CertificateRules> {
    if (!this.deps.settings) return DEFAULT_CERTIFICATE_RULES;
    const stored = await this.deps.settings.get(
      { organizationId },
      CERTIFICATE_RULES_SETTING.key,
      CERTIFICATE_RULES_SETTING.schema,
    );
    return stored ?? DEFAULT_CERTIFICATE_RULES;
  }

  private snapshotOf(row: PendingEvaluationRow): CertificateSnapshot {
    return {
      organizationName: row.organization_name,
      studentName: row.student_name,
      examName: row.exam_title,
      levelKey: levelKey(row.level_code),
      levelName: row.level_name,
      examCycle: examCycleOf(row.exam_starts_at ?? row.published_at, this.deps.config.timeZone),
      schoolName: row.school_name,
      overallRank: row.overall_rank,
      overallTotal: row.overall_total,
      percentile: row.percentile === null ? null : Number(row.percentile),
      publishedAt: iso(row.published_at),
    };
  }

  /**
   * The eligibility sweep: every published, finalized evaluation not handled yet gets the
   * certificates its result earns (idempotent: the unique key and the check row make a retry a
   * no-op), each queued for rendering. Also releases jobs whose worker vanished.
   */
  async processPublishedResults(limit = 100): Promise<{ evaluations: number; created: number }> {
    const now = this.now();
    await this.repository().releaseStuckJobs(new Date(now.getTime() - GENERATION_STUCK_MS), now);
    const pending = await this.repository().pendingEvaluations(limit);
    const rules = new Map<string, CertificateRules>();
    let created = 0;
    for (const row of pending) {
      let orgRules = rules.get(row.organization_id);
      if (!orgRules) {
        orgRules = await this.rulesOf(row.organization_id);
        rules.set(row.organization_id, orgRules);
      }
      const level = levelKey(row.level_code);
      const types = certificateTypesFor(
        {
          levelKey: level,
          levelSequence: row.level_sequence,
          qualificationStatus: row.qualification_status,
          overallRank: row.overall_rank,
          percentile: row.percentile === null ? null : Number(row.percentile),
        },
        orgRules,
      );
      const snapshot = this.snapshotOf(row);
      const ids = await withTransaction(this.deps.db, async (trx) => {
        const repository = new CertificatesRepository(trx);
        const inserted: { id: string; type: CertificateType }[] = [];
        for (const type of types) {
          const id = await repository.insertCertificateIfAbsent({
            organizationId: row.organization_id,
            number: newCertificateNumber(now),
            studentId: row.student_id,
            examId: row.exam_id,
            attemptId: row.attempt_id,
            evaluationId: row.evaluation_id,
            resultVersion: row.evaluation_version,
            revision: 1,
            type,
            level,
            examCycle: snapshot.examCycle,
            snapshot: { ...snapshot },
          });
          if (!id) continue;
          await repository.insertJob(id, GENERATION_MAX_ATTEMPTS);
          await repository.insertEvent({
            certificateId: id,
            event: 'CREATED',
            metadata: { resultVersion: row.evaluation_version },
          });
          inserted.push({ id, type });
        }
        await repository.markChecked(row.evaluation_id, inserted.length);
        return inserted;
      });
      created += ids.length;
      for (const { id, type } of ids) {
        await this.audit({
          action: 'certificates.certificate.created',
          outcome: 'success',
          actor: SYSTEM_ACTOR,
          tenant: { organizationId: row.organization_id },
          resource: { type: 'certificate', id },
          metadata: {
            certificateType: type,
            examId: row.exam_id,
            resultVersion: row.evaluation_version,
          },
        });
      }
    }
    return { evaluations: pending.length, created };
  }

  /**
   * Renders one queued certificate with the ACTIVE template of its type and level, stores it
   * privately and issues it; earlier copies are superseded. Failures retry with backoff, then the
   * job is dead-lettered (an admin can retry). Resolves true when a job was found.
   */
  async processNextGenerationJob(): Promise<boolean> {
    const now = this.now();
    const job = await this.repository().claimJob(now);
    if (!job) return false;
    const repository = this.repository();
    const certificate = await repository.certificateById(job.certificate_id);
    try {
      if (!certificate || certificate.status !== 'GENERATING') {
        await repository.finishJob(job.id, now);
        return true;
      }
      const template = await repository.activeTemplateFor(
        certificate.organization_id,
        certificate.certificate_type,
        certificate.exam_level,
      );
      if (!template) {
        throw new Error(
          `No active template for ${certificate.certificate_type} at ${certificate.exam_level}.`,
        );
      }
      const body = await this.renderCertificate(
        certificate,
        readConfiguration(template.configuration),
        now,
      );
      const key = this.certificateKey(certificate);
      const checksum = sha256(body);
      await this.deps.storage.putObject({
        key,
        body,
        contentType: 'application/pdf',
        checksumSha256: checksum,
      });
      const superseded = await withTransaction(this.deps.db, async (trx) => {
        const tx = new CertificatesRepository(trx);
        const issued = await tx.setIssued(certificate.id, {
          templateId: template.id,
          templateVersion: template.version,
          storageKey: key,
          sha256: checksum,
          issuedAt: now,
        });
        await tx.finishJob(job.id, now);
        if (!issued) return null;
        await tx.insertEvent({
          certificateId: certificate.id,
          event: 'ISSUED',
          metadata: { templateId: template.id, templateVersion: template.version },
        });
        const older = await tx.supersedeOlder(certificate, now);
        for (const id of older) {
          await tx.insertEvent({
            certificateId: id,
            event: 'SUPERSEDED',
            metadata: { by: certificate.certificate_number },
          });
        }
        return older;
      });
      if (superseded === null) return true;
      const tenant = { organizationId: certificate.organization_id };
      await this.audit({
        action: 'certificates.certificate.issued',
        outcome: 'success',
        actor: SYSTEM_ACTOR,
        tenant,
        resource: { type: 'certificate', id: certificate.id },
        metadata: {
          certificateNumber: certificate.certificate_number,
          templateId: template.id,
          templateVersion: template.version,
          supersedes: superseded,
        },
      });
    } catch (error) {
      const dead = job.attempt_count >= job.max_attempts;
      const message = failureText(error);
      await repository.failJob(job.id, {
        dead,
        error: message,
        nextRunAt: new Date(now.getTime() + generationBackoffMs(job.attempt_count)),
        now,
      });
      this.deps.logger?.warn(
        { err: error, certificateId: job.certificate_id, attempt: job.attempt_count, dead },
        'certificate generation failed',
      );
      if (dead && certificate) {
        await repository.insertEvent({
          certificateId: certificate.id,
          event: 'GENERATION_FAILED',
          reason: message,
        });
        await this.audit({
          action: 'certificates.generation.failed',
          outcome: 'failure',
          actor: SYSTEM_ACTOR,
          tenant: { organizationId: certificate.organization_id },
          resource: { type: 'certificate', id: certificate.id },
          metadata: { attempts: job.attempt_count, error: message },
        });
      }
    }
    return true;
  }

  // ==========================================================================================
  // Admin: templates
  // ==========================================================================================

  private templateDto(row: TemplateRow): TemplateDto {
    return {
      templateId: row.id,
      familyId: row.family_id,
      name: row.name,
      certificateType: row.certificate_type,
      level: row.exam_level,
      templateVersion: row.version,
      isLatest: row.is_latest,
      status: row.status,
      configuration: readConfiguration(row.configuration),
      issuedCount: row.issued_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async listTemplates(principal: Principal, query: TemplateListQuery): Promise<TemplateDto[]> {
    const { organizationId } = requireTenant(principal);
    const rows = await this.repository().listTemplates(organizationId, query);
    return rows.map((row) => this.templateDto(row));
  }

  private assertLevel(type: CertificateType, level: string): void {
    const issue = templateLevelIssue(type, level);
    if (issue) throw AppError.validation([{ field: 'body.level', issue }]);
  }

  /** Makes a template the active one of its type and level (the others are deactivated). */
  private static async activate(
    repository: CertificatesRepository,
    template: { id: string; family_id: string; organization_id: string },
    type: CertificateType,
    level: string,
    userId: string,
  ): Promise<string[]> {
    const others = await repository.deactivateOthers(
      template.organization_id,
      type,
      level,
      template.family_id,
      userId,
    );
    await repository.setTemplateStatus(template.id, 'ACTIVE', userId);
    return others;
  }

  async createTemplate(
    principal: Principal,
    body: CreateTemplateBody,
  ): Promise<TemplateSaveResultDto> {
    const { organizationId } = requireTenant(principal);
    this.assertLevel(body.certificateType, body.level);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CertificatesRepository(trx);
      // Inserted inactive first: only one template of a type and level may be active.
      const id = await repository.insertTemplate({
        organizationId,
        familyId: null,
        version: 1,
        name: body.name,
        certificateType: body.certificateType,
        level: body.level,
        configuration: body.configuration,
        status: 'INACTIVE',
        userId: principal.userId,
      });
      const row = await repository.templateById(organizationId, id);
      if (!row) throw AppError.notFound('template');
      const deactivated =
        body.status === 'ACTIVE'
          ? await CertificatesService.activate(
              repository,
              row,
              body.certificateType,
              body.level,
              principal.userId,
            )
          : [];
      const saved = await repository.templateById(organizationId, id);
      if (!saved) throw AppError.notFound('template');
      return { saved, deactivated };
    });
    await this.audit({
      action: 'certificates.template.created',
      outcome: 'success',
      resource: { type: 'certificate-template', id: outcome.saved.id },
      metadata: {
        certificateType: body.certificateType,
        level: body.level,
        status: body.status,
        deactivated: outcome.deactivated,
      },
    });
    return {
      template: this.templateDto(outcome.saved),
      versioned: false,
      previousVersion: null,
      deactivated: outcome.deactivated,
      message: 'Template created.',
    };
  }

  /**
   * `PUT /admin/certificate-templates/:templateId`: an unused version is edited in place; a
   * version that issued certificates is never changed: the next version is created instead.
   */
  async updateTemplate(
    principal: Principal,
    templateId: string,
    body: UpdateTemplateBody,
  ): Promise<TemplateSaveResultDto> {
    const { organizationId } = requireTenant(principal);
    this.assertLevel(body.certificateType, body.level);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CertificatesRepository(trx);
      const current = await repository.templateById(organizationId, templateId, true);
      if (!current) throw AppError.notFound('template');
      if (!current.is_latest || current.version !== body.templateVersion) {
        throw new AppError('TEMPLATE_VERSION_CONFLICT');
      }
      const wasActive = current.status === 'ACTIVE';
      const used = current.issued_count > 0;
      if (
        used &&
        (current.certificate_type !== body.certificateType || current.exam_level !== body.level)
      ) {
        throw AppError.validation([
          {
            field: 'body.certificateType',
            issue:
              'Certificates were issued with this template: its type and level cannot change. Create a new template instead.',
          },
        ]);
      }
      let id = current.id;
      if (used) {
        await repository.retireVersion(current.id, principal.userId);
        id = await repository.insertTemplate({
          organizationId,
          familyId: current.family_id,
          version: current.version + 1,
          name: body.name,
          certificateType: body.certificateType,
          level: body.level,
          configuration: body.configuration,
          status: 'INACTIVE',
          userId: principal.userId,
        });
      } else {
        if (wasActive) await repository.setTemplateStatus(current.id, 'INACTIVE', principal.userId);
        await repository.updateTemplateInPlace(current.id, {
          name: body.name,
          certificateType: body.certificateType,
          level: body.level,
          configuration: body.configuration,
          userId: principal.userId,
        });
      }
      const deactivated = wasActive
        ? await CertificatesService.activate(
            repository,
            { id, family_id: current.family_id, organization_id: organizationId },
            body.certificateType,
            body.level,
            principal.userId,
          )
        : [];
      const saved = await repository.templateById(organizationId, id);
      if (!saved) throw AppError.notFound('template');
      return { saved, deactivated, used, previousVersion: current.version };
    });
    await this.audit({
      action: outcome.used ? 'certificates.template.versioned' : 'certificates.template.updated',
      outcome: 'success',
      resource: { type: 'certificate-template', id: outcome.saved.id },
      metadata: {
        familyId: outcome.saved.family_id,
        version: outcome.saved.version,
        previousVersion: outcome.previousVersion,
        deactivated: outcome.deactivated,
      },
    });
    return {
      template: this.templateDto(outcome.saved),
      versioned: outcome.used,
      previousVersion: outcome.used ? outcome.previousVersion : null,
      deactivated: outcome.deactivated,
      message: outcome.used
        ? `Saved as version ${String(outcome.saved.version)}. Certificates already issued keep version ${String(outcome.previousVersion)}.`
        : 'Template saved.',
    };
  }

  async setTemplateStatus(
    principal: Principal,
    templateId: string,
    status: TemplateStatus,
  ): Promise<TemplateSaveResultDto> {
    const { organizationId } = requireTenant(principal);
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CertificatesRepository(trx);
      const current = await repository.templateById(organizationId, templateId, true);
      if (!current) throw AppError.notFound('template');
      // Earlier versions are history: only the latest version of a template can change status.
      if (!current.is_latest) throw new AppError('TEMPLATE_VERSION_CONFLICT');
      let deactivated: string[] = [];
      if (status === 'ACTIVE') {
        deactivated = await CertificatesService.activate(
          repository,
          current,
          current.certificate_type,
          current.exam_level,
          principal.userId,
        );
      } else {
        await repository.setTemplateStatus(current.id, 'INACTIVE', principal.userId);
      }
      const saved = await repository.templateById(organizationId, templateId);
      if (!saved) throw AppError.notFound('template');
      return { saved, deactivated, previous: current.status };
    });
    await this.audit({
      action:
        status === 'ACTIVE'
          ? 'certificates.template.activated'
          : 'certificates.template.deactivated',
      outcome: 'success',
      resource: { type: 'certificate-template', id: templateId },
      metadata: { previousStatus: outcome.previous, deactivated: outcome.deactivated },
    });
    return {
      template: this.templateDto(outcome.saved),
      versioned: false,
      previousVersion: null,
      deactivated: outcome.deactivated,
      message: status === 'ACTIVE' ? 'Template activated.' : 'Template deactivated.',
    };
  }

  // ==========================================================================================
  // Admin: certificates
  // ==========================================================================================

  private adminDto(row: AdminCertificateRow): AdminCertificateDto {
    return {
      certificateId: row.certificate_number,
      certificateType: row.certificate_type,
      level: row.exam_level,
      levelName: row.level_name,
      examName: row.exam_title,
      examCycle: row.exam_cycle,
      status: row.status,
      revision: row.revision,
      issuedAt: iso(row.issued_at),
      createdAt: row.created_at.toISOString(),
      student: { name: row.student_name, schoolName: row.school_name },
      generation: row.job_status
        ? {
            status: row.job_status,
            attempts: row.job_attempts ?? 0,
            maxAttempts: row.job_max_attempts ?? GENERATION_MAX_ATTEMPTS,
            lastError: row.job_error,
            nextRunAt: row.job_status === 'FAILED' ? iso(row.job_next_run_at) : null,
          }
        : null,
      outdatedResult:
        row.active_result_version !== null && row.active_result_version > row.result_version,
    };
  }

  async adminList(
    principal: Principal,
    query: AdminListQuery,
  ): Promise<{ items: AdminCertificateDto[]; pagination: PageMeta }> {
    const { organizationId } = requireTenant(principal);
    const { rows, total } = await this.repository().adminList(
      organizationId,
      {
        q: query.q,
        level: query.level,
        examCycle: query.examCycle,
        certificateType: query.certificateType,
        status: query.status,
        failedOnly: query.generation === 'FAILED',
      },
      toLimitOffset(query),
    );
    return {
      items: rows.map((row) => this.adminDto(row)),
      pagination: buildPageMeta(query, total),
    };
  }

  private async adminRow(
    principal: Principal,
    certificateId: string,
  ): Promise<AdminCertificateRow> {
    const { organizationId } = requireTenant(principal);
    const number = normalizeCertificateNumber(certificateId);
    const row = number
      ? await this.repository().adminCertificate(organizationId, number)
      : undefined;
    if (!row) throw new AppError('CERTIFICATE_NOT_FOUND');
    return row;
  }

  async adminDetail(
    principal: Principal,
    certificateId: string,
  ): Promise<AdminCertificateDetailDto> {
    const row = await this.adminRow(principal, certificateId);
    const repository = this.repository();
    const [template, history, supersedes, supersededBy, revokedBy] = await Promise.all([
      row.template_id ? repository.templateVersion(row.template_id) : undefined,
      repository.events(row.id),
      repository.numberOf(row.supersedes_id),
      repository.numberOf(row.superseded_by_id),
      repository.userLabel(row.revoked_by),
    ]);
    const downloadable = row.status !== 'GENERATING' && row.issued_at !== null;
    const link = downloadable ? this.link('certificate', row.id, 'admin') : null;
    return {
      ...this.adminDto(row),
      resultVersion: row.result_version,
      template: template
        ? { templateId: template.id, name: template.name, templateVersion: template.version }
        : null,
      revokedAt: iso(row.revoked_at),
      revokedBy,
      revocationReason: row.revocation_reason,
      supersedes,
      supersededBy,
      verificationUrl: `/verify/${row.certificate_number}`,
      downloadUrl: link?.downloadUrl ?? null,
      expiresIn: link?.expiresIn ?? null,
      history: history.map((event) => ({
        event: event.event,
        at: event.created_at.toISOString(),
        actor: event.actor,
        reason: event.reason,
      })),
    };
  }

  /**
   * `POST /admin/certificates/:certificateId/regenerate`: an issued certificate gets a new
   * revision (new number; the old one stays valid until the new one is issued, then it is
   * SUPERSEDED, never overwritten); a certificate whose generation failed is retried.
   */
  async regenerate(
    principal: Principal,
    certificateId: string,
    reason: string,
  ): Promise<RegenerateResultDto> {
    const row = await this.adminRow(principal, certificateId);
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CertificatesRepository(trx);
      const certificate = await repository.certificateById(row.id, true);
      if (!certificate) throw new AppError('CERTIFICATE_NOT_FOUND');
      const kind = regenerationKind(certificate.status);
      if (!kind) throw new AppError('CERTIFICATE_STATUS_CONFLICT');
      if (kind === 'RETRY') {
        await repository.requeueJob(certificate.id, GENERATION_MAX_ATTEMPTS, now);
        await repository.insertEvent({
          certificateId: certificate.id,
          event: 'GENERATION_RETRIED',
          actorId: principal.userId,
          reason,
        });
        return { kind, number: certificate.certificate_number, previous: null, id: certificate.id };
      }
      const pending = await repository.pendingRevisionOf(certificate.id);
      if (pending) {
        throw new AppError('CERTIFICATE_STATUS_CONFLICT', {
          message: `A regenerated certificate (${pending}) is already being prepared.`,
        });
      }
      // Corrections of the student's name or school are taken into the new revision.
      const names = await repository.currentNames(
        certificate.student_id,
        certificate.organization_id,
      );
      const snapshot = {
        ...certificate.snapshot,
        ...(names
          ? {
              studentName: names.student_name,
              schoolName: names.school_name,
              organizationName: names.organization_name,
            }
          : {}),
      };
      const number = newCertificateNumber(now);
      const id = await repository.insertCertificateIfAbsent({
        organizationId: certificate.organization_id,
        number,
        studentId: certificate.student_id,
        examId: certificate.exam_id,
        attemptId: certificate.attempt_id,
        evaluationId: certificate.evaluation_id,
        resultVersion: certificate.result_version,
        revision: await repository.nextRevision(certificate),
        type: certificate.certificate_type,
        level: certificate.exam_level,
        examCycle: certificate.exam_cycle,
        snapshot,
        supersedesId: certificate.id,
        createdBy: principal.userId,
      });
      if (!id) throw new AppError('CERTIFICATE_STATUS_CONFLICT');
      await repository.insertJob(id, GENERATION_MAX_ATTEMPTS);
      await repository.insertEvent({
        certificateId: id,
        event: 'CREATED',
        actorId: principal.userId,
        reason,
        metadata: { supersedes: certificate.certificate_number },
      });
      await repository.insertEvent({
        certificateId: certificate.id,
        event: 'REGENERATION_REQUESTED',
        actorId: principal.userId,
        reason,
        metadata: { newCertificate: number },
      });
      return { kind, number, previous: certificate.certificate_number, id };
    });
    await this.audit({
      action:
        outcome.kind === 'RETRY'
          ? 'certificates.generation.retried'
          : 'certificates.certificate.regeneration-requested',
      outcome: 'success',
      resource: { type: 'certificate', id: row.id },
      metadata: { reason, certificateNumber: outcome.number, previous: outcome.previous },
    });
    return {
      kind: outcome.kind,
      certificateId: outcome.number,
      previousCertificateId: outcome.previous,
      status: 'GENERATING',
    };
  }

  /** `PATCH /admin/certificates/:certificateId/status` (REVOKED with a reason; the record stays). */
  async revoke(
    principal: Principal,
    certificateId: string,
    reason: string,
  ): Promise<AdminCertificateDetailDto> {
    const row = await this.adminRow(principal, certificateId);
    const now = this.now();
    const previous = await withTransaction(this.deps.db, async (trx) => {
      const repository = new CertificatesRepository(trx);
      const certificate = await repository.certificateById(row.id, true);
      if (!certificate) throw new AppError('CERTIFICATE_NOT_FOUND');
      if (!canRevoke(certificate.status)) throw new AppError('CERTIFICATE_STATUS_CONFLICT');
      await repository.revoke(certificate.id, { by: principal.userId, reason, now });
      await repository.insertEvent({
        certificateId: certificate.id,
        event: 'REVOKED',
        actorId: principal.userId,
        reason,
      });
      return certificate.status;
    });
    await this.audit({
      action: 'certificates.certificate.revoked',
      outcome: 'success',
      resource: { type: 'certificate', id: row.id },
      metadata: { certificateNumber: row.certificate_number, previousStatus: previous, reason },
    });
    return this.adminDetail(principal, certificateId);
  }
}

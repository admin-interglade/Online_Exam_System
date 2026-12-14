import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type {
  FaceMatchProvider,
  FaceMatchResult,
} from '../../integrations/face-match/face-match-provider.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { inspectPhoto, PHOTO_MIME, PHOTO_PROBLEM_MESSAGES } from '../student-profile/index.js';
import { EXAM_IDENTITY_VERIFICATION_SETTING } from '../system-settings/index.js';

import { ExamIdentityRepository, type VerificationRow } from './exam-identity.repository.js';
import {
  canRetake,
  classifyOutcome,
  displayStatus,
  evaluateGate,
  type GateResult,
  IDENTITY_RETENTION_DAYS,
  type IdentityConfig,
  isComparing,
  resolveIdentityConfig,
  reviewStatusFor,
  statusMessage,
  type VerificationState,
} from './exam-identity.rules.js';
import type { EvidenceBody, IdentityVerificationDto } from './exam-identity.schemas.js';

/** How long one face comparison may take before it counts as "service unavailable". */
const FACE_MATCH_TIMEOUT_MS = 15_000;

export interface ExamIdentityDeps {
  readonly db: Kysely<Database>;
  readonly storage: ObjectStorageProvider;
  readonly faceMatch: FaceMatchProvider;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  readonly now?: () => Date;
}

type Student = NonNullable<Awaited<ReturnType<ExamIdentityRepository['findStudent']>>>;
type Exam = NonNullable<Awaited<ReturnType<ExamIdentityRepository['findVisibleExam']>>>;

/** The configuration of an exam for a student: defaults plus the organization's override. */
export async function loadIdentityConfig(
  settings: TenantSettingsProvider,
  scope: { organizationId: string; schoolId: string | null },
  proctoringEnabled: boolean,
): Promise<IdentityConfig> {
  const override = await settings.get(
    scope,
    EXAM_IDENTITY_VERIFICATION_SETTING.key,
    EXAM_IDENTITY_VERIFICATION_SETTING.schema,
  );
  return resolveIdentityConfig(proctoringEnabled, override);
}

function stateOf(
  row: VerificationRow | undefined,
  idCardSubmitted: boolean,
): VerificationState | null {
  if (!row) return null;
  return {
    status: row.status,
    reason: row.reason,
    reviewStatus: row.review_status,
    inProgressSince: row.in_progress_since,
    selfieSubmissions: row.selfie_submissions,
    idCardSubmitted,
  };
}

/**
 * Called by `POST /student/exams/:examId/start` inside its transaction (under its lock), before
 * an attempt is created: whether the identity checks allow the start. The open verification is
 * locked so a selfie submitted at the same moment cannot change the answer halfway.
 */
export async function identityGateForStart(
  executor: DbExecutor,
  config: IdentityConfig,
  studentId: string,
  examId: string,
  now: Date,
): Promise<GateResult> {
  if (!config.required && config.idCard !== 'REQUIRED') return { canStart: true, blockers: [] };
  const repository = new ExamIdentityRepository(executor);
  const row = await repository.lockOpen(studentId, examId);
  const idCard = row ? await repository.latestEvidence(row.id, 'ID_CARD') : undefined;
  return evaluateGate(config, stateOf(row, idCard !== undefined), now);
}

/** Called by `POST /start` right after it created the attempt: the evidence now belongs to it. */
export function linkIdentityVerification(
  executor: DbExecutor,
  studentId: string,
  examId: string,
  attemptId: string,
): Promise<boolean> {
  return new ExamIdentityRepository(executor).linkToAttempt(studentId, examId, attemptId);
}

/**
 * The face an attempt is checked against during the exam (webcam monitoring): the selfie of the
 * identity verification linked to the attempt, else the student's registered profile photo.
 * Null when neither exists or can be read; the caller then skips the face-match check.
 */
export async function faceReferenceForAttempt(
  deps: { db: DbExecutor; storage: ObjectStorageProvider },
  attemptId: string,
  studentId: string,
): Promise<{ body: Uint8Array; contentType: string; source: 'IDENTITY_SELFIE' | 'PROFILE_PHOTO' } | null> {
  const repository = new ExamIdentityRepository(deps.db);
  const selfie = await repository.attemptSelfie(attemptId);
  const candidates: { key: string; contentType: string; source: 'IDENTITY_SELFIE' | 'PROFILE_PHOTO' }[] = [];
  if (selfie) {
    candidates.push({
      key: selfie.storage_key,
      contentType: selfie.content_type,
      source: 'IDENTITY_SELFIE',
    });
  }
  const student = await repository.findStudent(studentId);
  if (student?.photo_storage_key && student.photo_content_type) {
    candidates.push({
      key: student.photo_storage_key,
      contentType: student.photo_content_type,
      source: 'PROFILE_PHOTO',
    });
  }
  for (const candidate of candidates) {
    try {
      const object = await deps.storage.getObject(candidate.key);
      if (object) {
        return { body: object.body, contentType: candidate.contentType, source: candidate.source };
      }
    } catch {
      // Unreadable: try the next reference.
    }
  }
  return null;
}

/**
 * Pre-exam identity verification (docs/exam-identity-verification-api.md). The student is always
 * the session; the exam's verification is found by (student, exam), never by a client id. The
 * outcome is decided here from the provider's answer and the configured threshold and policies.
 */
export class ExamIdentityService {
  constructor(private readonly deps: ExamIdentityDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private async load(repository: ExamIdentityRepository, principal: Principal, examId: string) {
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    const exam = await repository.findVisibleExam(student.organization_id, examId);
    if (!exam) throw AppError.notFound('exam');
    const config = await loadIdentityConfig(
      this.deps.settings,
      { organizationId: student.organization_id, schoolId: student.school_id },
      exam.proctoring_enabled,
    );
    return { student, exam, config };
  }

  /** `GET /identity-verification`: the requirements and the authoritative current state. */
  async status(principal: Principal, examId: string): Promise<IdentityVerificationDto> {
    const repository = new ExamIdentityRepository(this.deps.db);
    const { student, exam, config } = await this.load(repository, principal, examId);
    const now = this.now();
    const running = await repository.runningAttemptId(student.user_id, exam.id, now);
    // A running attempt resumes without the gate: show the verification it was started with.
    const row = running
      ? await repository.findByAttempt(running)
      : await repository.findOpen(student.user_id, exam.id);
    return this.toDto(repository, { student, exam, config, row, now, started: running !== null });
  }

  /** `POST /identity-verification/selfie`: store the selfie, compare it, record the outcome. */
  async submitSelfie(
    principal: Principal,
    examId: string,
    body: EvidenceBody,
  ): Promise<IdentityVerificationDto> {
    const repository = new ExamIdentityRepository(this.deps.db);
    const { student, exam, config } = await this.load(repository, principal, examId);
    if (!config.required) {
      throw new AppError('CONFLICT', {
        message: 'Identity verification is not required for this exam.',
      });
    }
    const now = this.now();
    await this.assertOpenForEvidence(repository, student, exam, now);
    const image = this.inspect(body);

    // Claim: one comparison at a time per student and exam, and a repeated submission id is a
    // no-op that returns the recorded state.
    const claim = await withTransaction(this.deps.db, async (trx) => {
      const tx = new ExamIdentityRepository(trx);
      const row = await this.openRow(tx, student, exam.id, now);
      if (await tx.hasEvidence(row.id, 'SELFIE', body.submissionId)) {
        return { kind: 'repeat' as const };
      }
      const state = stateOf(row, false);
      if (isComparing(state, now)) {
        throw new AppError('CONFLICT', { message: 'Your selfie is already being checked.' });
      }
      if (!canRetake(config, state, now)) {
        if (row.status === 'VERIFIED' || row.review_status === 'CLEARED') {
          throw new AppError('CONFLICT', { message: 'Your identity is already verified.' });
        }
        if (row.review_status === 'REJECTED') {
          throw new AppError('CONFLICT', {
            message: 'A reviewer could not confirm your identity. Contact support.',
          });
        }
        throw new AppError('RATE_LIMITED', {
          message: `You have used all ${String(config.maxSubmissions)} selfie attempts for this exam.`,
        });
      }
      await tx.claim(row.id, now);
      return { kind: 'claimed' as const, verificationId: row.id };
    });
    if (claim.kind === 'repeat') return this.status(principal, examId);

    const { verificationId } = claim;
    let storageKey: string | null = null;
    let outcome: ReturnType<typeof classifyOutcome>;
    try {
      storageKey = await this.store(student.organization_id, 'identity-selfies', image);
      const reference = await this.referencePhoto(student);
      const result = reference ? await this.compare(reference, image) : null;
      outcome = classifyOutcome({
        hasProfilePhoto: reference !== null,
        result,
        threshold: config.faceMatchThreshold,
      });
      const completedAt = this.now();
      const key = storageKey;
      await withTransaction(this.deps.db, async (trx) => {
        const tx = new ExamIdentityRepository(trx);
        await tx.insertEvidence({
          organizationId: student.organization_id,
          verificationId,
          type: 'SELFIE',
          submissionId: body.submissionId,
          storageKey: key,
          contentType: image.contentType,
          sizeBytes: image.bytes.length,
          sha256: image.sha256,
          capturedAt: completedAt,
          retentionUntil: retention(completedAt),
        });
        await tx.recordOutcome(verificationId, {
          outcome,
          threshold: config.faceMatchThreshold,
          provider: this.deps.faceMatch.name,
          reviewStatus: reviewStatusFor(outcome.status),
          completedAt,
        });
      });
    } catch (error) {
      await new ExamIdentityRepository(this.deps.db).releaseClaim(verificationId);
      if (storageKey) await this.deleteQuietly(storageKey);
      throw error;
    }
    // After the commit, outside the cleanup above: the stored evidence must never be deleted.
    // Scores and statuses only: the images and their keys never enter the audit trail.
    await this.deps.audit.record({
      action: 'exam-identity.selfie.verified',
      outcome: outcome.status === 'VERIFIED' ? 'success' : 'failure',
      actor: { type: 'user', id: student.user_id },
      resource: { type: 'exam-identity-verification', id: verificationId },
      metadata: {
        examId: exam.id,
        status: outcome.status,
        reason: outcome.reason,
        faceMatchScore: outcome.score,
        threshold: config.faceMatchThreshold,
        provider: this.deps.faceMatch.name,
        selfieSha256: image.sha256,
      },
    });
    return this.status(principal, examId);
  }

  /** `POST /identity-verification/id-card`: store an ID card image as evidence (not authenticated). */
  async submitIdCard(
    principal: Principal,
    examId: string,
    body: EvidenceBody,
  ): Promise<IdentityVerificationDto> {
    const repository = new ExamIdentityRepository(this.deps.db);
    const { student, exam, config } = await this.load(repository, principal, examId);
    if (config.idCard === 'NOT_REQUIRED') {
      throw new AppError('CONFLICT', { message: 'An ID card is not requested for this exam.' });
    }
    const now = this.now();
    await this.assertOpenForEvidence(repository, student, exam, now);
    const image = this.inspect(body);

    const existing = await repository.findOpen(student.user_id, exam.id);
    if (existing && (await repository.hasEvidence(existing.id, 'ID_CARD', body.submissionId))) {
      return this.status(principal, examId);
    }
    if (existing && existing.id_card_submissions >= config.maxSubmissions) {
      throw new AppError('RATE_LIMITED', {
        message: `You have used all ${String(config.maxSubmissions)} ID card uploads for this exam.`,
      });
    }

    // Stored before the row, so the row never points at an object that does not exist.
    const storageKey = await this.store(student.organization_id, 'identity-id-cards', image);
    let verificationId: string;
    try {
      verificationId = await withTransaction(this.deps.db, async (trx) => {
        const tx = new ExamIdentityRepository(trx);
        const row = await this.openRow(tx, student, exam.id, now);
        if (await tx.hasEvidence(row.id, 'ID_CARD', body.submissionId)) return row.id;
        if (row.id_card_submissions >= config.maxSubmissions) {
          throw new AppError('RATE_LIMITED', {
            message: `You have used all ${String(config.maxSubmissions)} ID card uploads for this exam.`,
          });
        }
        await tx.insertEvidence({
          organizationId: student.organization_id,
          verificationId: row.id,
          type: 'ID_CARD',
          submissionId: body.submissionId,
          storageKey,
          contentType: image.contentType,
          sizeBytes: image.bytes.length,
          sha256: image.sha256,
          capturedAt: now,
          retentionUntil: retention(now),
        });
        await tx.countIdCardSubmission(row.id);
        return row.id;
      });
    } catch (error) {
      await this.deleteQuietly(storageKey);
      throw error;
    }
    await this.deps.audit.record({
      action: 'exam-identity.id-card.submitted',
      outcome: 'success',
      actor: { type: 'user', id: student.user_id },
      resource: { type: 'exam-identity-verification', id: verificationId },
      metadata: { examId: exam.id, idCardSha256: image.sha256 },
    });
    return this.status(principal, examId);
  }

  // --- helpers ----------------------------------------------------------------------------------

  /**
   * Evidence is accepted only for an exam the student is registered for and can still start:
   * a confirmed registration, an exam that has not ended, and no attempt already running.
   */
  private async assertOpenForEvidence(
    repository: ExamIdentityRepository,
    student: Student,
    exam: Exam,
    now: Date,
  ): Promise<void> {
    if ((await repository.registrationStatus(student.user_id, exam.id)) !== 'CONFIRMED') {
      throw new AppError('NOT_ELIGIBLE', {
        message: 'You are not registered for this exam.',
      });
    }
    if (exam.status !== 'PUBLISHED' || (exam.ends_at && exam.ends_at.getTime() <= now.getTime())) {
      throw new AppError('CONFLICT', { message: 'This exam is no longer open.' });
    }
    if (await repository.runningAttemptId(student.user_id, exam.id, now)) {
      throw new AppError('CONFLICT', { message: 'Your exam has already started.' });
    }
  }

  /** The open verification, created on first use, locked for the transaction. */
  private async openRow(
    repository: ExamIdentityRepository,
    student: Student,
    examId: string,
    now: Date,
  ): Promise<VerificationRow> {
    await repository.insertOpen({
      organizationId: student.organization_id,
      studentId: student.user_id,
      examId,
      retentionUntil: retention(now),
    });
    const row = await repository.lockOpen(student.user_id, examId);
    if (!row) throw new AppError('CONFLICT', { message: 'Your exam has already started.' });
    return row;
  }

  private inspect(body: EvidenceBody) {
    const inspected = inspectPhoto(body.data, body.contentType);
    if (!inspected.ok) {
      throw AppError.validation([
        { field: 'body.data', issue: PHOTO_PROBLEM_MESSAGES[inspected.problem] },
      ]);
    }
    return {
      bytes: inspected.bytes,
      sha256: inspected.sha256,
      type: inspected.type,
      contentType: PHOTO_MIME[inspected.type],
    };
  }

  private async store(
    organizationId: string,
    purpose: string,
    image: ReturnType<ExamIdentityService['inspect']>,
  ): Promise<string> {
    const key = generateStorageKey(organizationId, purpose, image.type);
    try {
      await this.deps.storage.putObject({
        key,
        body: image.bytes,
        contentType: image.contentType,
        checksumSha256: image.sha256,
      });
    } catch {
      throw new AppError('SERVICE_UNAVAILABLE', {
        message: 'Your image could not be saved. Try again in a moment.',
      });
    }
    return key;
  }

  /** The registered profile photo, or null when there is none (or it can no longer be read). */
  private async referencePhoto(student: Student) {
    if (!student.photo_storage_key || !student.photo_content_type) return null;
    try {
      const object = await this.deps.storage.getObject(student.photo_storage_key);
      return object ? { body: object.body, contentType: student.photo_content_type } : null;
    } catch {
      return null;
    }
  }

  /** The provider's answer, or null when it failed, timed out or answered nonsense. */
  private async compare(
    reference: { body: Uint8Array; contentType: string },
    image: ReturnType<ExamIdentityService['inspect']>,
  ): Promise<FaceMatchResult | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          resolve(null);
        }, FACE_MATCH_TIMEOUT_MS);
      });
      return await Promise.race([
        this.deps.faceMatch.compare({
          reference,
          probe: { body: image.bytes, contentType: image.contentType },
        }),
        timeout,
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async deleteQuietly(key: string): Promise<void> {
    try {
      await this.deps.storage.deleteObject(key);
    } catch {
      // A leftover private object is harmless; failing the request over it would not be.
    }
  }

  private async toDto(
    repository: ExamIdentityRepository,
    input: {
      student: Student;
      exam: Exam;
      config: IdentityConfig;
      row: VerificationRow | undefined;
      now: Date;
      started: boolean;
    },
  ): Promise<IdentityVerificationDto> {
    const { config, row, now } = input;
    const [selfie, idCard] = row
      ? await Promise.all([
          repository.latestEvidence(row.id, 'SELFIE'),
          repository.latestEvidence(row.id, 'ID_CARD'),
        ])
      : [undefined, undefined];
    const state = stateOf(row, idCard !== undefined);
    const status = config.required ? displayStatus(state, now) : 'PENDING';
    // A running attempt resumes without the gate; otherwise the same rule as `POST /start`.
    const gate = input.started
      ? { canStart: true, blockers: [] }
      : evaluateGate(config, state, now);
    const open = !input.started;
    const idCardSubmissions = row?.id_card_submissions ?? 0;
    const documentStatus = idCard
      ? (idCard.document_status as 'NOT_VERIFIED' | 'VERIFIED' | 'REJECTED')
      : 'NOT_SUBMITTED';
    return {
      examId: input.exam.id,
      required: config.required,
      policy: {
        idCard: config.idCard,
        onMismatch: config.onMismatch,
        onMissingProfilePhoto: config.onMissingProfilePhoto,
        onServiceUnavailable: config.onServiceUnavailable,
        maxSubmissions: config.maxSubmissions,
      },
      profilePhotoAvailable: input.student.photo_storage_key !== null,
      status,
      reason: config.required && status !== 'IN_PROGRESS' ? (row?.reason ?? null) : null,
      message: statusMessage(config, state, now),
      faceMatchScore:
        config.required && row?.face_match_score != null ? Number(row.face_match_score) : null,
      reviewStatus: row?.review_status ?? 'NOT_REQUIRED',
      completedAt: row?.completed_at?.toISOString() ?? null,
      selfie: {
        submissions: row?.selfie_submissions ?? 0,
        maxSubmissions: config.maxSubmissions,
        canSubmit: open && config.required && canRetake(config, state, now),
        lastSubmittedAt: selfie?.captured_at.toISOString() ?? null,
      },
      idCard: {
        requirement: config.idCard,
        submitted: idCard !== undefined,
        submittedAt: idCard?.captured_at.toISOString() ?? null,
        documentStatus,
        canSubmit:
          open && config.idCard !== 'NOT_REQUIRED' && idCardSubmissions < config.maxSubmissions,
      },
      gate: { canStart: gate.canStart, blockers: [...gate.blockers] },
      serverTime: now.toISOString(),
    };
  }
}

function retention(now: Date): Date {
  return new Date(now.getTime() + IDENTITY_RETENTION_DAYS * 86_400_000);
}

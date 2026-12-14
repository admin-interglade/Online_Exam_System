import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { EvidenceType, Outcome, ReviewStatus } from './exam-identity.rules.js';

/**
 * Data access for pre-exam identity verification. Every read is scoped by the student taken from
 * the session and the exam; nothing here takes a verification or evidence id from a client.
 */
export class ExamIdentityRepository {
  constructor(readonly db: DbExecutor) {}

  /** The student with the reference to their registered photo (null: not a student). */
  findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select([
        'user_id',
        'organization_id',
        'school_id',
        'photo_storage_key',
        'photo_content_type',
      ])
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }

  /** The newest stored selfie of the verification linked to an attempt (null: none). */
  attemptSelfie(attemptId: string) {
    return this.db
      .selectFrom('exam_identity_evidence as ev')
      .innerJoin('exam_identity_verifications as v', 'v.id', 'ev.verification_id')
      .select(['ev.storage_key', 'ev.content_type'])
      .where('v.attempt_id', '=', attemptId)
      .where('ev.evidence_type', '=', 'SELFIE')
      .where('ev.purged_at', 'is', null)
      .orderBy('ev.captured_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** An exam of the organization that students can see (a DRAFT reads as missing). */
  findVisibleExam(organizationId: string, examId: string) {
    return this.db
      .selectFrom('exams')
      .select(['id', 'status', 'ends_at', 'proctoring_enabled'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', examId)
      .where('status', '!=', 'DRAFT')
      .executeTakeFirst();
  }

  async registrationStatus(studentId: string, examId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('exam_registrations')
      .select('status')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .executeTakeFirst();
    return row?.status ?? null;
  }

  /** The student's running attempt of the exam (before its deadline), if any. */
  async runningAttemptId(studentId: string, examId: string, now: Date): Promise<string | null> {
    const row = await this.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('status', '=', 'IN_PROGRESS')
      .where('expires_at', '>', now)
      .executeTakeFirst();
    return row?.id ?? null;
  }

  private verificationColumns() {
    return this.db
      .selectFrom('exam_identity_verifications')
      .select([
        'id',
        'status',
        'reason',
        'face_match_score',
        'review_status',
        'in_progress_since',
        'completed_at',
        'selfie_submissions',
        'id_card_submissions',
      ]);
  }

  /** The verification not yet linked to an attempt (the one the next start will use). */
  findOpen(studentId: string, examId: string) {
    return this.verificationColumns()
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('attempt_id', 'is', null)
      .executeTakeFirst();
  }

  /** The same row, locked for the rest of the transaction. */
  lockOpen(studentId: string, examId: string) {
    return this.verificationColumns()
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('attempt_id', 'is', null)
      .forUpdate()
      .executeTakeFirst();
  }

  findByAttempt(attemptId: string) {
    return this.verificationColumns().where('attempt_id', '=', attemptId).executeTakeFirst();
  }

  /** Creates the open verification unless another request just did (then nothing happens). */
  async insertOpen(values: {
    organizationId: string;
    studentId: string;
    examId: string;
    retentionUntil: Date;
  }): Promise<void> {
    await sql`
      insert into exam_identity_verifications
        (organization_id, student_id, exam_id, retention_until)
      values (${values.organizationId}, ${values.studentId}, ${values.examId},
        ${values.retentionUntil})
      on conflict (student_id, exam_id) where attempt_id is null do nothing
    `.execute(this.db);
  }

  /** Marks a comparison as running. */
  async claim(id: string, now: Date): Promise<void> {
    await this.db
      .updateTable('exam_identity_verifications')
      .set({ in_progress_since: now })
      .where('id', '=', id)
      .execute();
  }

  /** Ends a comparison that could not finish (nothing was recorded). */
  async releaseClaim(id: string): Promise<void> {
    await this.db
      .updateTable('exam_identity_verifications')
      .set({ in_progress_since: null })
      .where('id', '=', id)
      .execute();
  }

  async recordOutcome(
    id: string,
    values: {
      outcome: Outcome;
      threshold: number;
      provider: string;
      reviewStatus: ReviewStatus;
      completedAt: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('exam_identity_verifications')
      .set((eb) => ({
        status: values.outcome.status,
        reason: values.outcome.reason,
        face_match_score: values.outcome.score,
        threshold: values.threshold,
        provider: values.provider,
        review_status: values.reviewStatus,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
        in_progress_since: null,
        completed_at: values.completedAt,
        selfie_submissions: eb('selfie_submissions', '+', 1),
      }))
      .where('id', '=', id)
      .execute();
  }

  async countIdCardSubmission(id: string): Promise<void> {
    await this.db
      .updateTable('exam_identity_verifications')
      .set((eb) => ({ id_card_submissions: eb('id_card_submissions', '+', 1) }))
      .where('id', '=', id)
      .execute();
  }

  async hasEvidence(
    verificationId: string,
    type: EvidenceType,
    submissionId: string,
  ): Promise<boolean> {
    const row = await this.db
      .selectFrom('exam_identity_evidence')
      .select('id')
      .where('verification_id', '=', verificationId)
      .where('evidence_type', '=', type)
      .where('submission_id', '=', submissionId)
      .executeTakeFirst();
    return row !== undefined;
  }

  async insertEvidence(values: {
    organizationId: string;
    verificationId: string;
    type: EvidenceType;
    submissionId: string;
    storageKey: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    capturedAt: Date;
    retentionUntil: Date;
  }): Promise<void> {
    await this.db
      .insertInto('exam_identity_evidence')
      .values({
        organization_id: values.organizationId,
        verification_id: values.verificationId,
        evidence_type: values.type,
        submission_id: values.submissionId,
        storage_key: values.storageKey,
        content_type: values.contentType,
        size_bytes: values.sizeBytes,
        sha256: values.sha256,
        document_status: values.type === 'ID_CARD' ? 'NOT_VERIFIED' : 'NOT_APPLICABLE',
        captured_at: values.capturedAt,
        retention_until: values.retentionUntil,
      })
      .execute();
  }

  /** The newest evidence of a type (its time and, for an ID card, the document status). */
  latestEvidence(verificationId: string, type: EvidenceType) {
    return this.db
      .selectFrom('exam_identity_evidence')
      .select(['captured_at', 'document_status'])
      .where('verification_id', '=', verificationId)
      .where('evidence_type', '=', type)
      .orderBy('captured_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** Links the open verification to the attempt that `POST /start` just created. */
  async linkToAttempt(studentId: string, examId: string, attemptId: string): Promise<boolean> {
    const result = await this.db
      .updateTable('exam_identity_verifications')
      .set({ attempt_id: attemptId })
      .where('student_id', '=', studentId)
      .where('exam_id', '=', examId)
      .where('attempt_id', 'is', null)
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }
}

export type VerificationRow = NonNullable<Awaited<ReturnType<ExamIdentityRepository['findOpen']>>>;

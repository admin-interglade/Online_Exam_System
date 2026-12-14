import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { levelKey } from '../exam-attempts/exam-attempts.rules.js';
import { NotificationPublisher } from '../student-notifications/index.js';

import {
  type EligibilityListRow,
  LevelEligibilityRepository,
  type QualifiedSource,
  type SourceFilter,
  type StudentRecipient,
  type TargetExam,
} from './level-eligibility.repository.js';
import {
  derivedStatus,
  formatDay,
  formatWindow,
  grantsAccess,
  INVITATION_MESSAGES,
  type InvitationReason,
  invitationReason,
  targetExamState,
} from './level-eligibility.rules.js';
import type { EligibilityStatus } from './level-eligibility.tables.js';

/**
 * Next-level eligibility (docs/level-eligibility-api.md). Everything that creates an eligibility
 * goes through `applySource`: one transaction per (qualified result, target exam) that inserts the
 * row (unique per student and target exam, so a retry or a concurrent run changes nothing), makes
 * sure the student has a registration, and writes the in-app notification and the queued email.
 * Only a published result whose stored evaluation is QUALIFIED qualifies: never a score threshold.
 */

const SYSTEM_ACTOR = { type: 'system' as const, id: null };
const SWEEP_BATCH = 200;

export interface LevelEligibilityDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** The organization time zone, for the dates and times in the invitation. */
  readonly timeZone: string;
  readonly logger?: { error(object: unknown, message: string): void };
  readonly now?: () => Date;
}

/** Runs `work` in the caller's transaction, or in a new one when given the plain connection. */
async function inTransaction<T>(
  executor: DbExecutor,
  work: (trx: DbExecutor) => Promise<T>,
): Promise<T> {
  if (executor.isTransaction) return work(executor);
  return withTransaction(executor, work);
}

export type InvitationResult =
  | {
      readonly kind: 'ELIGIBLE';
      readonly eligibilityId: string;
      readonly status: EligibilityStatus;
      readonly examId: string;
      readonly qualifiedAt: Date | null;
      readonly expiresAt: Date | null;
    }
  | { readonly kind: 'NOT_ELIGIBLE'; readonly reason: InvitationReason; readonly message: string };

export interface EligibilityItemDto {
  id: string;
  studentId: string;
  name: string;
  email: string;
  school: string | null;
  status: EligibilityStatus;
  origin: 'QUALIFICATION' | 'ADMIN';
  sourceExam: { examId: string; name: string } | null;
  sourceAttemptId: string | null;
  qualifiedAt: string | null;
  expiresAt: string | null;
  reason: string | null;
  usedAttempts: number;
}

function itemOf(row: EligibilityListRow): EligibilityItemDto {
  return {
    id: row.id,
    studentId: row.student_id,
    name: row.full_name,
    email: row.email,
    school: row.school_name,
    status: row.derived_status,
    origin: row.origin,
    sourceExam:
      row.source_exam_id && row.source_exam_title
        ? { examId: row.source_exam_id, name: row.source_exam_title }
        : null,
    sourceAttemptId: row.source_attempt_id,
    qualifiedAt: row.qualified_at?.toISOString() ?? null,
    expiresAt: row.expires_at?.toISOString() ?? null,
    reason: row.reason,
    usedAttempts: row.used_attempts,
  };
}

export class LevelEligibilityService {
  private readonly emails = new EmailNotificationQueue();

  constructor(private readonly deps: LevelEligibilityDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private async record(event: AuditInput): Promise<void> {
    try {
      await this.deps.audit.record(event);
    } catch (error) {
      this.deps.logger?.error({ err: error }, 'level eligibility audit failed');
    }
  }

  // ==========================================================================================
  // Creation (system)
  // ==========================================================================================

  /** In-app notification and queued email for a new eligibility (inside its transaction). */
  private async notify(
    trx: DbExecutor,
    student: StudentRecipient,
    target: TargetExam,
    eligibilityId: string,
    now: Date,
  ): Promise<void> {
    const date = formatDay(target.starts_at, this.deps.timeZone);
    const time = formatWindow(target.starts_at, target.ends_at, this.deps.timeZone);
    const link =
      target.level_sequence === 2 ? '/app/student/level-2' : `/app/student/exams/${target.id}`;
    await new NotificationPublisher(trx).notify({
      organizationId: student.organization_id,
      userId: student.user_id,
      category: 'EXAM_SCHEDULE',
      title: `You have qualified for ${target.level_name}`,
      message: `Congratulations! You have qualified for ${target.level_name}: ${target.title}. Date: ${date}. Time: ${time}. Duration: ${String(target.duration_minutes)} minutes. Please complete the system compatibility check before starting.`,
      link,
    });
    await this.emails.enqueue(trx, {
      organizationId: student.organization_id,
      eventType: 'LEVEL_ELIGIBILITY',
      recipient: { userId: student.user_id, email: student.email, name: student.full_name },
      data: {
        studentName: student.full_name,
        levelName: target.level_name,
        examName: target.title,
        examDate: date,
        examTime: time,
        durationMinutes: target.duration_minutes,
        link,
      },
      reference: { module: 'exams', id: target.id },
      idempotencyKey: `LEVEL_ELIGIBILITY:${eligibilityId}`,
      now,
    });
  }

  /**
   * One qualified result against the active exams of its next level: creates the eligibilities
   * that do not exist yet. Returns how many were created. Idempotent and safe to run concurrently.
   */
  private async applySource(
    executor: DbExecutor,
    source: QualifiedSource,
    onlyExamId?: string,
  ): Promise<number> {
    const now = this.now();
    const targets = (
      await new LevelEligibilityRepository(executor).activeTargets(
        source.organization_id,
        source.category_id,
        source.next_level_code,
        now,
      )
    ).filter((target) => !onlyExamId || target.id === onlyExamId);
    let created = 0;
    for (const target of targets) {
      const id = await inTransaction(executor, async (trx) => {
        const repository = new LevelEligibilityRepository(trx);
        const student = await repository.student(source.student_id);
        if (!student) return null;
        const insertedId = await repository.insertEligibility({
          organizationId: source.organization_id,
          studentId: source.student_id,
          sourceExamId: source.source_exam_id,
          sourceAttemptId: source.attempt_id,
          sourceLevelId: source.source_level_id,
          targetExamId: target.id,
          targetLevelId: target.exam_level_id,
          origin: 'QUALIFICATION',
          qualifiedAt: source.evaluated_at,
          publishedAt: source.published_at,
          expiresAt: target.ends_at,
          reason: null,
          createdBy: null,
        });
        if (!insertedId) return null;
        // Fee-free exams (or exams that do not charge before the first attempt) confirm at once.
        const feeFirst = target.fee_required_for_first_attempt && Number(target.fee_amount) > 0;
        await repository.ensureRegistration({
          organizationId: student.organization_id,
          schoolId: student.school_id,
          examId: target.id,
          studentId: student.user_id,
          confirmed: !feeFirst,
          now,
        });
        await this.notify(trx, student, target, insertedId, now);
        await repository.markNotified(insertedId, now);
        return insertedId;
      });
      if (id) {
        created += 1;
        await this.record({
          action: 'level-eligibility.created',
          outcome: 'success',
          actor: SYSTEM_ACTOR,
          resource: { type: 'exam-level-eligibility', id },
          metadata: {
            studentId: source.student_id,
            sourceAttemptId: source.attempt_id,
            targetExamId: target.id,
          },
        });
      }
    }
    return created;
  }

  /** `processLevelQualification(attemptId)`: eligibilities for one published, qualified result. */
  async processLevelQualification(attemptId: string): Promise<{ created: number }> {
    const sources = await new LevelEligibilityRepository(this.deps.db).qualifiedSources({
      attemptId,
      now: this.now(),
    });
    let created = 0;
    for (const source of sources) created += await this.applySource(this.deps.db, source);
    return { created };
  }

  /** The same for every qualified, published result of an exam, in batches (after publication). */
  async processExamResults(examId: string): Promise<{ created: number }> {
    const repository = new LevelEligibilityRepository(this.deps.db);
    const sources = await repository.qualifiedSources({ examId, now: this.now() });
    let created = 0;
    for (const source of sources) {
      try {
        created += await this.applySource(this.deps.db, source);
      } catch (error) {
        // The sweep finds it again: one student's failure never blocks the rest.
        this.deps.logger?.error(
          { err: error, attemptId: source.attempt_id },
          'level eligibility was not created',
        );
      }
    }
    return { created };
  }

  /**
   * A target exam became visible (or an admin asked): create the missing eligibilities for the
   * qualified students of the previous level in the exam's category.
   */
  async syncEligibilityForExam(
    organizationId: string,
    examId: string,
  ): Promise<{ created: number; alreadyEligible: number }> {
    const repository = new LevelEligibilityRepository(this.deps.db);
    const exam = await repository.targetExam(organizationId, examId);
    if (!exam) throw AppError.notFound('Exam');
    const key = levelKey(exam.level_code);
    const filter = (extra: Partial<SourceFilter> = {}): SourceFilter => ({
      nextLevelKey: key,
      now: this.now(),
      ...extra,
    });
    const all = (await repository.qualifiedSources(filter())).filter(
      (source) => source.organization_id === organizationId && source.category_id === exam.category_id,
    );
    let created = 0;
    for (const source of all) {
      try {
        created += await this.applySource(this.deps.db, source, exam.id);
      } catch (error) {
        this.deps.logger?.error(
          { err: error, attemptId: source.attempt_id },
          'level eligibility sync failed for one student',
        );
      }
    }
    return { created, alreadyEligible: Math.max(all.length - created, 0) };
  }

  /**
   * Self-healing for one student when a target exam is looked at: creates the eligibility they
   * are entitled to but that has not been created yet (a failed publish hook, a result published
   * before this feature). Runs in the caller's transaction when given one.
   */
  async ensureForStudent(
    executor: DbExecutor,
    student: { userId: string; organizationId: string; categoryId: string | null },
    target: { examId: string; levelCode: string },
  ): Promise<boolean> {
    if (!student.categoryId) return false;
    const sources = await new LevelEligibilityRepository(executor).qualifiedSources({
      studentId: student.userId,
      nextLevelKey: levelKey(target.levelCode),
      now: this.now(),
    });
    let created = 0;
    for (const source of sources) {
      if (source.organization_id !== student.organizationId) continue;
      created += await this.applySource(executor, source, target.examId);
    }
    return created > 0;
  }

  /** Withdraws the eligibilities whose source evaluation is no longer qualified (re-evaluation). */
  private async revokeStale(filter: { attemptId?: string; examId?: string }): Promise<number> {
    const repository = new LevelEligibilityRepository(this.deps.db);
    const ids = await repository.staleEligibilityIds(filter);
    for (const id of ids) {
      await repository.setStatus(id, {
        status: 'NOT_ELIGIBLE',
        reason: 'The Level qualification was withdrawn after a re-evaluation.',
      });
      await this.record({
        action: 'level-eligibility.revoked',
        outcome: 'success',
        actor: SYSTEM_ACTOR,
        resource: { type: 'exam-level-eligibility', id },
        metadata: { automatic: true, reason: 'qualification withdrawn by re-evaluation' },
      });
    }
    return ids.length;
  }

  /** After a re-evaluation: new qualifications create eligibility, lost ones withdraw it. */
  async reconcileAttempt(attemptId: string): Promise<void> {
    await this.processLevelQualification(attemptId);
    await this.revokeStale({ attemptId });
  }

  /** After a ranking run (rank/percentile based qualification is final now). */
  async reconcileExam(examId: string): Promise<void> {
    await this.processExamResults(examId);
    await this.revokeStale({ examId });
  }

  /**
   * `processPendingQualifications`: the background sweep. Creates the eligibilities that are still
   * missing (failed hooks, results published earlier) and withdraws the stale ones.
   */
  async processPendingQualifications(
    options: { limit?: number } = {},
  ): Promise<{ processed: number; created: number; revoked: number }> {
    const repository = new LevelEligibilityRepository(this.deps.db);
    const sources = await repository.qualifiedSources({
      unprocessed: true,
      now: this.now(),
      limit: options.limit ?? SWEEP_BATCH,
    });
    let created = 0;
    for (const source of sources) {
      try {
        created += await this.applySource(this.deps.db, source);
      } catch (error) {
        this.deps.logger?.error(
          { err: error, attemptId: source.attempt_id },
          'level eligibility sweep failed for one result',
        );
      }
    }
    const revoked = await this.revokeStale({});
    return { processed: sources.length, created, revoked };
  }

  // ==========================================================================================
  // Student invitation
  // ==========================================================================================

  /** The invitation for the exams of one level: an eligible exam, or why there is none. */
  async invitationForLevel(userId: string, sequence: number): Promise<InvitationResult> {
    const repository = new LevelEligibilityRepository(this.deps.db);
    const student = await repository.student(userId);
    if (!student) throw AppError.forbidden();
    const now = this.now();
    const level = await repository.levelBySequence(student.organization_id, sequence);
    if (!level) {
      return {
        kind: 'NOT_ELIGIBLE',
        reason: 'NO_EXAM_SCHEDULED',
        message: INVITATION_MESSAGES.NO_EXAM_SCHEDULED,
      };
    }

    const pick = async () => {
      const rows = await repository.rowsForLevel(student.user_id, level.id);
      const usable = rows
        .map((row) => ({
          row,
          status: derivedStatus({ status: row.status, expiresAt: row.expires_at }, now),
          state: targetExamState(
            { status: row.exam_status, startsAt: row.starts_at, endsAt: row.ends_at },
            now,
          ),
        }))
        .filter((item) => grantsAccess(item.status) && item.state !== 'CANCELLED');
      const order = { OPEN: 0, SCHEDULED: 1, CLOSED: 2, CANCELLED: 3 } as const;
      usable.sort((a, b) => order[a.state] - order[b.state]);
      return { rows, best: usable[0] };
    };

    let { rows, best } = await pick();
    if (!best) {
      // Qualified but nothing was created yet (a failed hook, or the exam was scheduled later).
      const sources = await repository.qualifiedSources({
        studentId: student.user_id,
        nextLevelKey: levelKey(level.code),
        now,
      });
      for (const source of sources) await this.applySource(this.deps.db, source);
      ({ rows, best } = await pick());
    }
    if (best) {
      return {
        kind: 'ELIGIBLE',
        eligibilityId: best.row.id,
        status: best.status,
        examId: best.row.target_exam_id,
        qualifiedAt: null,
        expiresAt: best.row.expires_at,
      };
    }

    const [sources, results] = await Promise.all([
      repository.qualifiedSources({
        studentId: student.user_id,
        nextLevelKey: levelKey(level.code),
        now,
      }),
      repository.resultsOfLevel(student.organization_id, student.user_id, sequence - 1),
    ]);
    const reason = invitationReason({
      rows: rows.map((row) => ({
        status: derivedStatus({ status: row.status, expiresAt: row.expires_at }, now),
      })),
      hasQualifiedSource: sources.length > 0,
      results,
    });
    return { kind: 'NOT_ELIGIBLE', reason, message: INVITATION_MESSAGES[reason] };
  }

  // ==========================================================================================
  // Admin
  // ==========================================================================================

  private async examIn(principal: Principal, examId: string) {
    const organizationId = requireTenant(principal).organizationId;
    const exam = await new LevelEligibilityRepository(this.deps.db).targetExam(
      organizationId,
      examId,
    );
    if (!exam) throw AppError.notFound('Exam');
    return { exam, organizationId };
  }

  async list(
    principal: Principal,
    examId: string,
    query: {
      status?: EligibilityStatus | undefined;
      search?: string | undefined;
      page: number;
      pageSize: number;
    },
  ) {
    const { organizationId } = await this.examIn(principal, examId);
    const { rows, total } = await new LevelEligibilityRepository(this.deps.db).list({
      organizationId,
      examId,
      now: this.now(),
      status: query.status ?? null,
      search: query.search?.trim() || null,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return {
      items: rows.map(itemOf),
      pagination: buildPageMeta({ page: query.page, pageSize: query.pageSize }, total),
    };
  }

  /** An exceptional eligibility: a student who did not qualify through Level N-1, with a reason. */
  async grant(
    principal: Principal,
    examId: string,
    body: { studentId: string; reason: string; expiresAt?: string | undefined },
  ): Promise<EligibilityItemDto> {
    const { exam, organizationId } = await this.examIn(principal, examId);
    const now = this.now();
    if (exam.level_sequence < 2) {
      throw AppError.validation([
        { field: 'examId', issue: 'Eligibility applies to exams of Level 2 and above.' },
      ]);
    }
    if (exam.status !== 'PUBLISHED' || exam.cancelled_at) {
      throw new AppError('CONFLICT', {
        details: [{ field: 'examId', issue: 'Only a scheduled exam can be granted eligibility.' }],
      });
    }
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : exam.ends_at;
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw AppError.validation([{ field: 'expiresAt', issue: 'The expiry must be in the future.' }]);
    }

    const id = await withTransaction(this.deps.db, async (trx) => {
      const repository = new LevelEligibilityRepository(trx);
      const student = await repository.studentOfOrganization(organizationId, body.studentId);
      if (!student) throw AppError.notFound('Student');
      if (student.category_status !== 'ASSIGNED' || student.category_id !== exam.category_id) {
        throw AppError.validation([
          { field: 'studentId', issue: 'The student’s category does not match this exam.' },
        ]);
      }
      const existing = await repository.findForStudentAndExam(student.user_id, exam.id);
      let eligibilityId: string;
      let before: string | null = null;
      if (existing) {
        const status = derivedStatus(
          { status: existing.status, expiresAt: existing.expires_at },
          now,
        );
        if (status === 'ELIGIBLE') throw new AppError('ALREADY_ELIGIBLE');
        if (status === 'USED') throw new AppError('ELIGIBILITY_LOCKED');
        before = status;
        await repository.reactivate(existing.id, {
          reason: body.reason,
          expiresAt,
          updatedBy: principal.userId,
        });
        eligibilityId = existing.id;
      } else {
        const inserted = await repository.insertEligibility({
          organizationId,
          studentId: student.user_id,
          sourceExamId: null,
          sourceAttemptId: null,
          sourceLevelId: null,
          targetExamId: exam.id,
          targetLevelId: exam.exam_level_id,
          origin: 'ADMIN',
          qualifiedAt: null,
          publishedAt: null,
          expiresAt,
          reason: body.reason,
          createdBy: principal.userId,
        });
        // A concurrent grant of the same student: the other one won.
        if (!inserted) throw new AppError('ALREADY_ELIGIBLE');
        eligibilityId = inserted;
      }
      const feeFirst = exam.fee_required_for_first_attempt && Number(exam.fee_amount) > 0;
      await repository.ensureRegistration({
        organizationId,
        schoolId: student.school_id,
        examId: exam.id,
        studentId: student.user_id,
        confirmed: !feeFirst,
        now,
      });
      await this.notify(trx, student, exam, eligibilityId, now);
      await repository.markNotified(eligibilityId, now);
      await this.record({
        action: 'level-eligibility.granted',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'exam-level-eligibility', id: eligibilityId },
        metadata: {
          examId: exam.id,
          studentId: student.user_id,
          reason: body.reason,
          before,
          after: 'ELIGIBLE',
          expiresAt: expiresAt?.toISOString() ?? null,
        },
      });
      return eligibilityId;
    });
    const { rows } = await new LevelEligibilityRepository(this.deps.db).list({
      organizationId,
      examId,
      now: this.now(),
      status: null,
      search: null,
      limit: 500,
      offset: 0,
    });
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) throw AppError.notFound('Eligibility');
    return itemOf(row);
  }

  async revoke(
    principal: Principal,
    examId: string,
    eligibilityId: string,
    body: { reason: string },
  ): Promise<{ id: string; status: EligibilityStatus }> {
    const { organizationId } = await this.examIn(principal, examId);
    const now = this.now();
    await withTransaction(this.deps.db, async (trx) => {
      const repository = new LevelEligibilityRepository(trx);
      const row = await repository.findById(organizationId, examId, eligibilityId);
      if (!row) throw AppError.notFound('Eligibility');
      const before = derivedStatus({ status: row.status, expiresAt: row.expires_at }, now);
      if (before === 'USED') throw new AppError('ELIGIBILITY_LOCKED');
      await repository.setStatus(row.id, {
        status: 'NOT_ELIGIBLE',
        reason: body.reason,
        updatedBy: principal.userId,
      });
      await this.record({
        action: 'level-eligibility.revoked',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'exam-level-eligibility', id: row.id },
        metadata: {
          examId,
          studentId: row.student_id,
          reason: body.reason,
          before,
          after: 'NOT_ELIGIBLE',
        },
      });
    });
    return { id: eligibilityId, status: 'NOT_ELIGIBLE' };
  }

  async sync(
    principal: Principal,
    examId: string,
  ): Promise<{ created: number; alreadyEligible: number }> {
    const { organizationId } = await this.examIn(principal, examId);
    const result = await this.syncEligibilityForExam(organizationId, examId);
    await this.record({
      action: 'level-eligibility.synced',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'exam', id: examId },
      metadata: { ...result },
    });
    return result;
  }
}

/** USED marking for the finalize transaction (the student has used up the exam's attempts). */
export async function markEligibilityUsed(
  executor: DbExecutor,
  studentId: string,
  examId: string,
): Promise<boolean> {
  return new LevelEligibilityRepository(executor).markUsedIfExhausted(studentId, examId);
}

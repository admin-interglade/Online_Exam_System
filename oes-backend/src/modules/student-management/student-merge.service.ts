import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { DbSessionStore } from '../auth/index.js';

import { StudentManagementRepository } from './student-management.repository.js';
import type { MergeBody, MergePreviewDto } from './student-management.schemas.js';
import {
  organizationOf,
  type StudentManagementDeps,
  StudentManagementService,
  studentStatus,
  toDetail,
  toSummary,
} from './student-management.service.js';
import { MERGED_TABLES, StudentMergeRepository } from './student-merge.repository.js';

type Conflict = MergePreviewDto['conflicts'][number];

/**
 * Merges a duplicate student account (source) into the account that stays (target), ADR 0010.
 *
 * In one transaction, with both accounts locked: payments, exam registrations, attempts and
 * results move to the target (answers and proctoring records follow their attempts); the source
 * is deactivated and marked as merged, keeps its own profile data, and its sessions end. Nothing
 * is deleted. A merge is refused (409) when it would break a rule: both registered for the same
 * exam, both paid the registration fee, or the source has an attempt in progress. A source can
 * be merged once.
 */
export class StudentMergeService {
  private readonly students: StudentManagementService;

  constructor(private readonly deps: StudentManagementDeps) {
    this.students = new StudentManagementService(deps);
  }

  async preview(
    principal: Principal,
    sourceId: string,
    targetId: string,
  ): Promise<MergePreviewDto> {
    const organizationId = organizationOf(principal);
    const { source, target, conflicts } = await this.check(
      this.deps.db,
      organizationId,
      sourceId,
      targetId,
    );
    const toMove = await new StudentMergeRepository(this.deps.db).counts(organizationId, sourceId);
    return {
      source: toSummary(source),
      target: toSummary(target),
      toMove,
      conflicts,
      canMerge: conflicts.length === 0,
    };
  }

  async merge(principal: Principal, body: MergeBody) {
    const organizationId = organizationOf(principal);
    const sourceId = body.sourceStudentId;
    const targetId = body.targetStudentId;
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      await new StudentManagementRepository(trx).lock(organizationId, [sourceId, targetId]);
      const { source, target, conflicts } = await this.check(
        trx,
        organizationId,
        sourceId,
        targetId,
      );
      if (conflicts.length > 0) {
        throw new AppError('STUDENT_MERGE_CONFLICT', {
          details: conflicts.map((conflict) => ({ field: conflict.code, issue: conflict.message })),
        });
      }
      const merges = new StudentMergeRepository(trx);
      const moved: Record<string, number> = {};
      for (const table of MERGED_TABLES) {
        moved[table] = await merges.move(table, organizationId, sourceId, targetId);
      }
      const now = new Date();
      const sourceStatus = studentStatus(source);
      await merges.closeSource({
        sourceId,
        targetId,
        by: principal.userId,
        reason: `Merged into ${target.full_name}: ${body.reason}`.slice(0, 500),
        previous: sourceStatus === 'PENDING_PAYMENT' ? 'PENDING_PAYMENT' : 'ACTIVE',
        at: now,
      });
      moved.targetActivated = (await merges.activateIfFeePaid(targetId)) ? 1 : 0;
      const sessionsRevoked = await new DbSessionStore(trx).revokeAllForUser(sourceId, 'ADMIN');
      const mergeId = await merges.insertMerge({
        organizationId,
        sourceId,
        targetId,
        reason: body.reason,
        identityVerification: body.identityVerification,
        moved,
        by: principal.userId,
      });
      return { mergeId, moved, sessionsRevoked };
    });

    for (const [role, id] of [
      ['source', sourceId],
      ['target', targetId],
    ] as const) {
      await this.deps.audit.record({
        action: role === 'source' ? 'students.account.merged-away' : 'students.account.merged-into',
        outcome: 'success',
        resource: { type: 'student', id },
        tenant: { organizationId, schoolId: null },
        metadata: {
          sourceStudentId: sourceId,
          targetStudentId: targetId,
          reason: body.reason,
          ...(role === 'source' ? { sessionsRevoked: outcome.sessionsRevoked } : {}),
        },
      });
    }
    return {
      mergeId: outcome.mergeId,
      source: toDetail(await this.students.row(this.deps.db, organizationId, sourceId)),
      target: toDetail(await this.students.row(this.deps.db, organizationId, targetId)),
      moved: outcome.moved,
    };
  }

  private async check(db: DbExecutor, organizationId: string, sourceId: string, targetId: string) {
    if (sourceId === targetId) {
      throw AppError.validation([
        { field: 'body.targetStudentId', issue: 'Choose two different accounts.' },
      ]);
    }
    const source = await this.students.row(db, organizationId, sourceId);
    const target = await this.students.row(db, organizationId, targetId);
    if (source.merged_into_user_id || target.merged_into_user_id) {
      throw new AppError('STUDENT_MERGED', {
        message: 'One of these accounts was already merged into another one.',
      });
    }
    const merges = new StudentMergeRepository(db);
    const conflicts: Conflict[] = [];
    const shared = await merges.sharedExams(sourceId, targetId);
    if (shared.length > 0) {
      conflicts.push({
        code: 'SAME_EXAM_REGISTRATION',
        message: `Both accounts are registered for ${shared.join(', ')}. Cancel one registration first.`,
      });
    }
    if (
      (await merges.hasPaidRegistrationFee(sourceId)) &&
      (await merges.hasPaidRegistrationFee(targetId))
    ) {
      conflicts.push({
        code: 'BOTH_PAID_REGISTRATION_FEE',
        message: 'Both accounts paid the registration fee. Refund one of them first.',
      });
    }
    if (await merges.hasAttemptInProgress(sourceId)) {
      conflicts.push({
        code: 'ATTEMPT_IN_PROGRESS',
        message: 'The duplicate account has an exam attempt in progress. Wait until it ends.',
      });
    }
    return { source, target, conflicts };
  }
}

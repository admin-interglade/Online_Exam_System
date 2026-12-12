import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import { readAuditHistory } from '../../observability/audit/audit-history.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  checkDateOfBirth,
  DATE_OF_BIRTH_MESSAGES,
  DbSessionStore,
  resolveAgeAsOf,
} from '../auth/index.js';
import { SchoolsService } from '../schools/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';

import {
  type StudentFilters,
  StudentManagementRepository,
  type StudentRow,
} from './student-management.repository.js';
import {
  type ListStudentsQuery,
  STUDENT_STATUSES,
  type StudentAction,
  type StudentDetailDto,
  type StudentStatus,
  type StudentSummaryDto,
  type UpdateStudentBody,
} from './student-management.schemas.js';
import type { CategorySnapshot, FieldChange } from './student-management.tables.js';

export interface StudentManagementDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly config: Pick<AppConfig, 'audit'>;
}

/** Rows each detail section shows (newest first). */
export const SECTION_LIMIT = 100;

const HISTORY_DETAIL_KEYS = [
  'changed',
  'reason',
  'source',
  'categoryChanged',
  'sessionsRevoked',
  'sourceStudentId',
  'targetStudentId',
  'changeRequestId',
  'decision',
] as const;

export function studentStatus(
  row: Pick<StudentRow, 'user_status' | 'merged_into_user_id'>,
): StudentStatus {
  if (row.merged_into_user_id) return 'MERGED';
  if (row.user_status === 'ACTIVE') return 'ACTIVE';
  if (row.user_status === 'PENDING_PAYMENT') return 'PENDING_PAYMENT';
  return 'DEACTIVATED';
}

export function toSummary(row: StudentRow): StudentSummaryDto {
  return {
    id: row.user_id,
    name: row.full_name,
    email: row.email,
    mobile: row.mobile,
    school:
      row.school_id && row.school_name && row.school_code
        ? { id: row.school_id, name: row.school_name, code: row.school_code }
        : null,
    schoolNameOther: row.school_name_other,
    category:
      row.category_id && row.category_name
        ? { id: row.category_id, name: row.category_name }
        : null,
    categoryStatus: row.category_status,
    grade: row.grade,
    status: studentStatus(row),
    registeredAt: row.created_at.toISOString(),
  };
}

export function toDetail(row: StudentRow): StudentDetailDto {
  const status = studentStatus(row);
  const actions: StudentAction[] = [];
  if (status !== 'MERGED') {
    actions.push('EDIT', status === 'DEACTIVATED' ? 'REACTIVATE' : 'DEACTIVATE', 'MERGE');
  }
  return {
    ...toSummary(row),
    dateOfBirth: row.date_of_birth,
    ageAtRegistration: row.age_at_registration,
    gender: row.gender,
    parentGuardianName: row.parent_guardian_name,
    address: row.address,
    emailVerified: row.email_verified,
    mobileVerified: row.mobile_verified,
    categoryReviewReason: row.category_review_reason,
    deactivation:
      status === 'DEACTIVATED' || status === 'MERGED'
        ? {
            at: (row.deactivated_at ?? row.updated_at).toISOString(),
            reason: row.deactivation_reason,
            by: row.deactivated_by_name,
          }
        : null,
    mergedInto:
      row.merged_into_user_id && row.merged_at
        ? {
            id: row.merged_into_user_id,
            name: row.merged_into_name ?? '',
            mergedAt: row.merged_at.toISOString(),
          }
        : null,
    pendingChangeRequestId: row.pending_request_id,
    updatedAt: row.updated_at.toISOString(),
    allowedActions: actions,
  };
}

const snapshot = (
  row: Pick<StudentRow, 'category_id' | 'category_name' | 'category_status'>,
): CategorySnapshot => ({
  status: row.category_status,
  id: row.category_id,
  name: row.category_name,
});

export interface ProfileChangeInput {
  readonly dateOfBirth?: string | undefined;
  readonly grade?: number | undefined;
  readonly schoolId?: string | undefined;
}

export interface AppliedChange {
  readonly updatedFields: FieldChange['field'][];
  readonly categoryRecalculated: boolean;
  readonly categoryBefore: CategorySnapshot;
  readonly categoryAfter: CategorySnapshot;
}

/**
 * Central student management for Portal Admins (ADR 0010): search across all schools of the
 * organization, details and related records, profile corrections with category recalculation,
 * deactivation and reactivation. School-scoped principals (School Admins) are refused.
 */
export class StudentManagementService {
  constructor(private readonly deps: StudentManagementDeps) {}

  async list(principal: Principal, query: ListStudentsQuery) {
    const organizationId = organizationOf(principal);
    const repository = new StudentManagementRepository(this.deps.db);
    const filters: StudentFilters = {
      name: query.name || undefined,
      email: query.email || undefined,
      mobile: query.mobile || undefined,
      schoolId: query.schoolId,
      category: query.category,
      grade: query.grade,
      status: query.status,
    };
    const [rows, total] = await Promise.all([
      repository.search(organizationId, filters, query.sort, toLimitOffset(query)),
      repository.count(organizationId, filters),
    ]);
    return { items: rows.map(toSummary), page: buildPageMeta(query, total) };
  }

  /** Filter and form choices: the organization's categories, grades and statuses. */
  async options(principal: Principal) {
    const rows = await new StudentManagementRepository(this.deps.db).categories(
      organizationOf(principal),
    );
    return {
      categories: rows.map((row) => ({ id: row.id, name: row.name, isActive: row.is_active })),
      grades: Array.from({ length: 12 }, (_, index) => index + 1),
      statuses: [...STUDENT_STATUSES],
    };
  }

  async get(principal: Principal, id: string): Promise<StudentDetailDto> {
    return toDetail(await this.row(this.deps.db, organizationOf(principal), id));
  }

  async payments(principal: Principal, id: string) {
    const organizationId = organizationOf(principal);
    await this.row(this.deps.db, organizationId, id);
    const rows = await new StudentManagementRepository(this.deps.db).payments(
      organizationId,
      id,
      SECTION_LIMIT,
    );
    return section(rows, (row) => ({
      id: row.id,
      purpose: row.purpose,
      exam:
        row.exam_id && row.exam_code && row.exam_title
          ? { id: row.exam_id, code: row.exam_code, title: row.exam_title }
          : null,
      amount: row.amount,
      amountRefunded: row.amount_refunded,
      currency: row.currency,
      status: row.status,
      provider: row.provider,
      paidAt: row.paid_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async attempts(principal: Principal, id: string) {
    const organizationId = organizationOf(principal);
    await this.row(this.deps.db, organizationId, id);
    const rows = await new StudentManagementRepository(this.deps.db).attempts(
      organizationId,
      id,
      SECTION_LIMIT,
    );
    return section(rows, (row) => ({
      id: row.id,
      exam: { id: row.exam_id, code: row.exam_code, title: row.exam_title },
      attemptNumber: row.attempt_number,
      status: row.status,
      startedAt: row.started_at.toISOString(),
      submittedAt: row.submitted_at?.toISOString() ?? null,
      disqualifiedReason: row.disqualified_reason,
    }));
  }

  async results(principal: Principal, id: string) {
    const organizationId = organizationOf(principal);
    await this.row(this.deps.db, organizationId, id);
    const rows = await new StudentManagementRepository(this.deps.db).results(
      organizationId,
      id,
      SECTION_LIMIT,
    );
    return section(rows, (row) => ({
      id: row.id,
      exam: { id: row.exam_id, code: row.exam_code, title: row.exam_title },
      attemptId: row.attempt_id,
      marksObtained: row.marks_obtained,
      totalMarks: row.total_marks,
      percentage: row.percentage,
      rank: row.rank,
      percentile: row.percentile,
      grade: row.grade,
      outcome: row.outcome,
      status: row.status,
      publishedAt: row.published_at?.toISOString() ?? null,
    }));
  }

  async proctoring(principal: Principal, id: string) {
    const organizationId = organizationOf(principal);
    await this.row(this.deps.db, organizationId, id);
    const repository = new StudentManagementRepository(this.deps.db);
    const [snapshots, events] = await Promise.all([
      repository.flaggedSnapshots(organizationId, id, SECTION_LIMIT),
      repository.proctoringEvents(organizationId, id, SECTION_LIMIT),
    ]);
    return {
      flaggedSnapshots: snapshots.slice(0, SECTION_LIMIT).map((row) => ({
        id: row.id,
        attemptId: row.attempt_id,
        exam: { id: row.exam_id, code: row.exam_code, title: row.exam_title },
        capturedAt: row.captured_at.toISOString(),
        flags: row.flags,
        reviewStatus: row.review_status,
        reviewNote: row.review_note,
      })),
      events: events.slice(0, SECTION_LIMIT).map((row) => ({
        id: row.id,
        attemptId: row.attempt_id,
        exam: { id: row.exam_id, code: row.exam_code, title: row.exam_title },
        eventType: row.event_type,
        severity: row.severity,
        occurredAt: row.occurred_at.toISOString(),
      })),
      truncated: snapshots.length > SECTION_LIMIT || events.length > SECTION_LIMIT,
    };
  }

  /** Profile changes with old and new values, plus the account's audit trail. */
  async history(principal: Principal, id: string) {
    const organizationId = organizationOf(principal);
    await this.row(this.deps.db, organizationId, id);
    const changes = await new StudentManagementRepository(this.deps.db).profileChanges(
      id,
      SECTION_LIMIT,
    );
    const audit =
      this.deps.config.audit.sink === 'database'
        ? {
            available: true,
            entries: await readAuditHistory(this.deps.db, {
              organizationId,
              resourceType: 'student',
              resourceId: id,
              detailKeys: HISTORY_DETAIL_KEYS,
              limit: SECTION_LIMIT,
            }),
          }
        : { available: false, entries: [] };
    return {
      profileChanges: changes.map((row) => ({
        id: row.id,
        source: row.source,
        changeRequestId: row.change_request_id,
        changes: row.changes,
        categoryBefore: row.category_before,
        categoryAfter: row.category_after,
        reason: row.reason,
        changedBy: { id: row.changed_by, name: row.changed_by_name },
        createdAt: row.created_at.toISOString(),
      })),
      audit,
    };
  }

  /** Admin correction of date of birth, grade and school, with category recalculation. */
  async update(principal: Principal, id: string, body: UpdateStudentBody) {
    const organizationId = organizationOf(principal);
    const applied = await withTransaction(this.deps.db, (trx) =>
      this.applyChanges(trx, {
        organizationId,
        studentId: id,
        actorId: principal.userId,
        changes: body,
        reason: body.reason,
        source: 'ADMIN_EDIT',
        changeRequestId: null,
      }),
    );
    await this.auditProfileChange(organizationId, id, applied, body.reason, 'ADMIN_EDIT', null);
    return { student: await this.get(principal, id), ...applied };
  }

  /**
   * Applies validated profile changes inside the caller's transaction (admin edit or an approved
   * change request). Throws for invalid values; records old and new values.
   */
  async applyChanges(
    trx: DbExecutor,
    input: {
      organizationId: string;
      studentId: string;
      actorId: string;
      changes: ProfileChangeInput;
      reason: string;
      source: 'ADMIN_EDIT' | 'CHANGE_REQUEST';
      changeRequestId: string | null;
    },
  ): Promise<AppliedChange> {
    const repository = new StudentManagementRepository(trx);
    await repository.lock(input.organizationId, [input.studentId]);
    const current = await this.row(trx, input.organizationId, input.studentId);
    if (current.merged_into_user_id) throw new AppError('STUDENT_MERGED');

    const fieldChanges: FieldChange[] = [];
    const next = {
      dateOfBirth: input.changes.dateOfBirth ?? current.date_of_birth,
      grade: input.changes.grade ?? current.grade,
      schoolId: input.changes.schoolId ?? current.school_id,
    };
    if (next.dateOfBirth !== current.date_of_birth) {
      fieldChanges.push({
        field: 'dateOfBirth',
        from: current.date_of_birth,
        to: next.dateOfBirth,
      });
    }
    if (next.grade !== current.grade) {
      fieldChanges.push({ field: 'grade', from: current.grade, to: next.grade });
    }
    if (next.schoolId !== current.school_id) {
      fieldChanges.push({ field: 'schoolId', from: current.school_id, to: next.schoolId });
    }
    if (fieldChanges.length === 0) {
      throw AppError.validation([{ issue: 'These values are already on the profile.' }]);
    }

    // Age is counted on the age cut-off date, or on the registration date (the basis the
    // category was first assigned on) when none is set.
    const dob = checkDateOfBirth(
      next.dateOfBirth,
      current.registration_date,
      await resolveAgeAsOf(trx, input.organizationId, current.registration_date),
    );
    if (!dob.ok) {
      throw AppError.validation([
        { field: 'body.dateOfBirth', issue: DATE_OF_BIRTH_MESSAGES[dob.issue] },
      ]);
    }
    if (input.changes.schoolId !== undefined && next.schoolId !== current.school_id) {
      const school = (
        await new SchoolsService(trx).refs(input.organizationId, [input.changes.schoolId])
      ).get(input.changes.schoolId);
      if (!school) throw AppError.forbidden(undefined, 'school-out-of-scope');
      if (school.status !== 'ACTIVE') throw new AppError('SCHOOL_INACTIVE');
    }

    const before = snapshot(current);
    const recalculate = fieldChanges.some((change) => change.field !== 'schoolId');
    let after = before;
    let category = {
      id: current.category_id,
      status: current.category_status as string,
      reviewReason: current.category_review_reason,
    };
    if (recalculate) {
      const resolved = await new StudentCategoriesService().resolve(
        trx,
        input.organizationId,
        dob.age,
        next.grade,
      );
      category =
        resolved.status === 'ASSIGNED'
          ? { id: resolved.category.id, status: 'ASSIGNED', reviewReason: null }
          : { id: null, status: 'PENDING_REVIEW', reviewReason: resolved.reason };
      after = {
        status: resolved.status,
        id: resolved.status === 'ASSIGNED' ? resolved.category.id : null,
        name: resolved.status === 'ASSIGNED' ? resolved.category.name : null,
      };
    }

    const schoolChanged = next.schoolId !== current.school_id;
    await repository.updateProfile(input.studentId, {
      dateOfBirth: next.dateOfBirth,
      ageAtRegistration: dob.age,
      grade: next.grade,
      schoolId: next.schoolId,
      schoolNameOther: schoolChanged ? null : current.school_name_other,
      category,
    });
    await repository.recordProfileChange({
      organizationId: input.organizationId,
      studentId: input.studentId,
      source: input.source,
      changeRequestId: input.changeRequestId,
      changes: fieldChanges,
      categoryBefore: before,
      categoryAfter: after,
      reason: input.reason,
      changedBy: input.actorId,
    });
    return {
      updatedFields: fieldChanges.map((change) => change.field),
      categoryRecalculated: recalculate,
      categoryBefore: before,
      categoryAfter: after,
    };
  }

  async auditProfileChange(
    organizationId: string,
    studentId: string,
    applied: AppliedChange,
    reason: string,
    source: 'ADMIN_EDIT' | 'CHANGE_REQUEST',
    changeRequestId: string | null,
  ): Promise<void> {
    await this.deps.audit.record({
      action: 'students.profile.updated',
      outcome: 'success',
      resource: { type: 'student', id: studentId },
      tenant: { organizationId, schoolId: null },
      metadata: {
        changed: applied.updatedFields,
        reason,
        source,
        categoryChanged:
          applied.categoryBefore.id !== applied.categoryAfter.id ||
          applied.categoryBefore.status !== applied.categoryAfter.status,
        ...(changeRequestId ? { changeRequestId } : {}),
      },
    });
  }

  async deactivate(principal: Principal, id: string, reason: string) {
    const organizationId = organizationOf(principal);
    const outcome = await withTransaction(this.deps.db, (trx) =>
      this.deactivateIn(trx, { organizationId, actorId: principal.userId, id, reason }),
    );
    if (outcome.changed) {
      await this.deps.audit.record({
        action: 'students.account.deactivated',
        outcome: 'success',
        resource: { type: 'student', id },
        tenant: { organizationId, schoolId: null },
        metadata: { reason, sessionsRevoked: outcome.revoked },
      });
    }
    return {
      student: await this.get(principal, id),
      changed: outcome.changed,
      sessionsRevoked: outcome.revoked,
    };
  }

  /**
   * Deactivates inside the caller's transaction (records who, when, why and the status to
   * restore, and ends the student's sessions). The caller audits. Payments, attempts, results
   * and history are kept.
   */
  async deactivateIn(
    trx: DbExecutor,
    input: { organizationId: string; actorId: string; id: string; reason: string },
  ): Promise<{ changed: boolean; revoked: number }> {
    const repository = new StudentManagementRepository(trx);
    await repository.lock(input.organizationId, [input.id]);
    const current = await this.row(trx, input.organizationId, input.id);
    const status = studentStatus(current);
    if (status === 'MERGED') throw new AppError('STUDENT_MERGED');
    if (status === 'DEACTIVATED') return { changed: false, revoked: 0 };
    await repository.deactivate(input.id, {
      by: input.actorId,
      reason: input.reason,
      previous: status,
      at: new Date(),
    });
    const revoked = await new DbSessionStore(trx).revokeAllForUser(input.id, 'ADMIN');
    return { changed: true, revoked };
  }

  /** Restores the status the account had before it was deactivated. */
  async reactivate(principal: Principal, id: string, reason: string) {
    const organizationId = organizationOf(principal);
    const changed = await withTransaction(this.deps.db, (trx) =>
      this.reactivateIn(trx, { organizationId, id }),
    );
    if (changed) {
      await this.deps.audit.record({
        action: 'students.account.reactivated',
        outcome: 'success',
        resource: { type: 'student', id },
        tenant: { organizationId, schoolId: null },
        metadata: { reason },
      });
    }
    return { student: await this.get(principal, id), changed, sessionsRevoked: 0 };
  }

  /** Reactivation inside the caller's transaction; the caller audits. */
  async reactivateIn(
    trx: DbExecutor,
    input: { organizationId: string; id: string },
  ): Promise<boolean> {
    const repository = new StudentManagementRepository(trx);
    await repository.lock(input.organizationId, [input.id]);
    const current = await this.row(trx, input.organizationId, input.id);
    const status = studentStatus(current);
    if (status === 'MERGED') throw new AppError('STUDENT_MERGED');
    if (status !== 'DEACTIVATED') return false;
    await repository.reactivate(input.id, current.status_before_deactivation ?? 'ACTIVE');
    return true;
  }

  async row(db: DbExecutor, organizationId: string, id: string): Promise<StudentRow> {
    const row = await new StudentManagementRepository(db).find(organizationId, id);
    if (!row) throw AppError.notFound('student');
    return row;
  }
}

/** Management is organization-level: School Admins (school-scoped) are refused. */
export function organizationOf(principal: Principal): string {
  const tenant = requireTenant(principal);
  if (tenant.schoolId != null) throw AppError.forbidden(undefined, 'school-scoped-principal');
  return tenant.organizationId;
}

function section<TRow, TItem>(rows: readonly TRow[], map: (row: TRow) => TItem) {
  return { items: rows.slice(0, SECTION_LIMIT).map(map), truncated: rows.length > SECTION_LIMIT };
}

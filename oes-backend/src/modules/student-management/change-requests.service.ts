import { sql } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { withTransaction } from '../../database/transaction.js';
import { checkDateOfBirth, DATE_OF_BIRTH_MESSAGES, resolveAgeAsOf } from '../auth/index.js';
import { SchoolsService } from '../schools/index.js';

import type {
  ChangeRequestDto,
  DecisionBody,
  ListChangeRequestsQuery,
  SubmitChangeRequestBody,
} from './student-management.schemas.js';
import {
  type AppliedChange,
  organizationOf,
  type StudentManagementDeps,
  StudentManagementService,
  studentStatus,
} from './student-management.service.js';
import type { ChangeRequestStatus, RequestedChanges } from './student-management.tables.js';

interface RequestRow {
  id: string;
  organization_id: string;
  student_id: string;
  requested_changes: RequestedChanges;
  student_note: string | null;
  status: ChangeRequestStatus;
  created_at: Date;
  decided_at: Date | null;
  decided_by_name: string | null;
  decision_reason: string | null;
  student_name: string;
  student_email: string;
  dob: string;
  grade: number;
  school_id: string | null;
  school_name: string | null;
}

const REQUEST_SELECT = sql`
  select r.id, r.organization_id, r.student_id, r.requested_changes, r.student_note, r.status,
    r.created_at, r.decided_at, d.display_name as decided_by_name, r.decision_reason,
    sp.full_name as student_name, u.email as student_email,
    to_char(sp.date_of_birth, 'YYYY-MM-DD') as dob, sp.grade, sp.school_id, s.name as school_name
  from profile_change_requests r
  join student_profiles sp on sp.user_id = r.student_id
  join users u on u.id = r.student_id
  left join schools s on s.id = sp.school_id
  left join users d on d.id = r.decided_by
`;

/**
 * Profile change requests (ADR 0010): students ask for corrections of date of birth, grade or
 * school; Portal Admins approve (the change goes through the same validation and category
 * recalculation as an admin edit) or reject, with a reason. A request is decided once; a
 * student has at most one pending request.
 */
export class ChangeRequestsService {
  private readonly students: StudentManagementService;

  constructor(private readonly deps: StudentManagementDeps) {
    this.students = new StudentManagementService(deps);
  }

  async list(principal: Principal, query: ListChangeRequestsQuery) {
    const organizationId = organizationOf(principal);
    const { limit, offset } = toLimitOffset(query);
    const order = query.status === 'PENDING' ? sql`r.created_at asc` : sql`r.decided_at desc`;
    const { rows } = await sql<RequestRow>`
      ${REQUEST_SELECT}
      where r.organization_id = ${organizationId} and r.status = ${query.status}
      order by ${order}, r.id limit ${limit} offset ${offset}
    `.execute(this.deps.db);
    const { rows: totals } = await sql<{ total: string }>`
      select count(*) as total from profile_change_requests
      where organization_id = ${organizationId} and status = ${query.status}
    `.execute(this.deps.db);
    return {
      items: await this.toDtos(organizationId, rows),
      page: buildPageMeta(query, Number(totals[0]?.total ?? 0)),
    };
  }

  async get(principal: Principal, requestId: string): Promise<ChangeRequestDto> {
    const organizationId = organizationOf(principal);
    return this.load(organizationId, requestId);
  }

  async decide(principal: Principal, requestId: string, body: DecisionBody) {
    const organizationId = organizationOf(principal);
    const result = await withTransaction(this.deps.db, async (trx) => {
      const { rows } = await sql<{
        status: ChangeRequestStatus;
        student_id: string;
        requested_changes: RequestedChanges;
      }>`
        select status, student_id, requested_changes from profile_change_requests
        where id = ${requestId} and organization_id = ${organizationId} for update
      `.execute(trx);
      const request = rows[0];
      if (!request) throw AppError.notFound('change request');
      if (request.status !== 'PENDING') throw new AppError('CHANGE_REQUEST_DECIDED');

      let applied: AppliedChange | null = null;
      if (body.decision === 'APPROVED') {
        applied = await this.students.applyChanges(trx, {
          organizationId,
          studentId: request.student_id,
          actorId: principal.userId,
          changes: request.requested_changes,
          reason: body.reason,
          source: 'CHANGE_REQUEST',
          changeRequestId: requestId,
        });
      }
      await sql`
        update profile_change_requests set status = ${body.decision}, decided_by = ${principal.userId},
          decided_at = now(), decision_reason = ${body.reason}
        where id = ${requestId}
      `.execute(trx);
      return { studentId: request.student_id, applied };
    });

    if (result.applied) {
      await this.students.auditProfileChange(
        organizationId,
        result.studentId,
        result.applied,
        body.reason,
        'CHANGE_REQUEST',
        requestId,
      );
    }
    await this.deps.audit.record({
      action:
        body.decision === 'APPROVED'
          ? 'students.change-request.approved'
          : 'students.change-request.rejected',
      outcome: 'success',
      resource: { type: 'student', id: result.studentId },
      tenant: { organizationId, schoolId: null },
      metadata: { changeRequestId: requestId, decision: body.decision, reason: body.reason },
    });
    const { applied } = result;
    return {
      request: await this.load(organizationId, requestId),
      update: applied
        ? {
            updatedFields: applied.updatedFields,
            categoryRecalculated: applied.categoryRecalculated,
            categoryBefore: applied.categoryBefore,
            categoryAfter: applied.categoryAfter,
          }
        : null,
    };
  }

  // --- students ---------------------------------------------------------------------------

  /** A student asks for a correction of their own profile. */
  async submit(principal: Principal, body: SubmitChangeRequestBody): Promise<ChangeRequestDto> {
    const { rows: own } = await sql<{ organization_id: string }>`
      select organization_id from student_profiles where user_id = ${principal.userId}
    `.execute(this.deps.db);
    const organizationId = own[0]?.organization_id;
    if (!organizationId) throw AppError.forbidden(undefined, 'no-student-profile');
    const student = await this.students.row(this.deps.db, organizationId, principal.userId);
    if (studentStatus(student) === 'MERGED') throw new AppError('STUDENT_MERGED');

    if (body.dateOfBirth !== undefined) {
      const dob = checkDateOfBirth(
        body.dateOfBirth,
        student.registration_date,
        await resolveAgeAsOf(this.deps.db, organizationId, student.registration_date),
      );
      if (!dob.ok) {
        throw AppError.validation([
          { field: 'body.dateOfBirth', issue: DATE_OF_BIRTH_MESSAGES[dob.issue] },
        ]);
      }
    }
    if (body.schoolId !== undefined) {
      const school = (
        await new SchoolsService(this.deps.db).refs(organizationId, [body.schoolId])
      ).get(body.schoolId);
      if (school?.status !== 'ACTIVE') {
        throw AppError.validation([
          { field: 'body.schoolId', issue: 'Choose a school from the list.' },
        ]);
      }
    }
    const requested: RequestedChanges = {
      ...(body.dateOfBirth !== undefined && body.dateOfBirth !== student.date_of_birth
        ? { dateOfBirth: body.dateOfBirth }
        : {}),
      ...(body.grade !== undefined && body.grade !== student.grade ? { grade: body.grade } : {}),
      ...(body.schoolId !== undefined && body.schoolId !== student.school_id
        ? { schoolId: body.schoolId }
        : {}),
    };
    if (Object.keys(requested).length === 0) {
      throw AppError.validation([{ issue: 'These values are already on your profile.' }]);
    }

    let id: string;
    try {
      const row = await this.deps.db
        .insertInto('profile_change_requests')
        .values({
          organization_id: organizationId,
          student_id: principal.userId,
          requested_changes: JSON.stringify(requested),
          student_note: body.note === '' ? null : (body.note ?? null),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      id = row.id;
    } catch (error) {
      if (
        (error as { constraint?: string }).constraint === 'uq_profile_change_requests_one_pending'
      ) {
        throw new AppError('CHANGE_REQUEST_PENDING');
      }
      throw error;
    }
    await this.deps.audit.record({
      action: 'students.change-request.submitted',
      outcome: 'success',
      resource: { type: 'student', id: principal.userId },
      tenant: { organizationId, schoolId: null },
      metadata: { changeRequestId: id, changed: Object.keys(requested) },
    });
    return this.load(organizationId, id);
  }

  /** The student's own requests, newest first (who decided is not shown). */
  async listOwn(principal: Principal) {
    const { rows } = await sql<RequestRow>`
      ${REQUEST_SELECT} where r.student_id = ${principal.userId}
      order by r.created_at desc limit 50
    `.execute(this.deps.db);
    const organizationId = rows[0]?.organization_id ?? '';
    return (await this.toDtos(organizationId, rows)).map(
      ({ decidedBy: _decidedBy, ...rest }) => rest,
    );
  }

  // --- helpers --------------------------------------------------------------------------------

  private async load(organizationId: string, requestId: string): Promise<ChangeRequestDto> {
    const { rows } = await sql<RequestRow>`
      ${REQUEST_SELECT} where r.id = ${requestId} and r.organization_id = ${organizationId}
    `.execute(this.deps.db);
    const [dto] = await this.toDtos(organizationId, rows);
    if (!dto) throw AppError.notFound('change request');
    return dto;
  }

  private async toDtos(
    organizationId: string,
    rows: readonly RequestRow[],
  ): Promise<ChangeRequestDto[]> {
    const schoolIds = rows.flatMap((row) =>
      row.requested_changes.schoolId ? [row.requested_changes.schoolId] : [],
    );
    const schools = await new SchoolsService(this.deps.db).refs(organizationId, schoolIds);
    return rows.map((row) => {
      const changes: ChangeRequestDto['changes'] = [];
      const wanted = row.requested_changes;
      if (wanted.dateOfBirth !== undefined) {
        changes.push({
          field: 'dateOfBirth',
          current: row.dob,
          requested: wanted.dateOfBirth,
          currentLabel: null,
          requestedLabel: null,
        });
      }
      if (wanted.grade !== undefined) {
        changes.push({
          field: 'grade',
          current: row.grade,
          requested: wanted.grade,
          currentLabel: null,
          requestedLabel: null,
        });
      }
      if (wanted.schoolId !== undefined) {
        changes.push({
          field: 'schoolId',
          current: row.school_id,
          requested: wanted.schoolId,
          currentLabel: row.school_name,
          requestedLabel: schools.get(wanted.schoolId)?.name ?? null,
        });
      }
      return {
        id: row.id,
        student: {
          id: row.student_id,
          name: row.student_name,
          email: row.student_email,
          schoolName: row.school_name,
        },
        changes,
        studentNote: row.student_note,
        status: row.status,
        createdAt: row.created_at.toISOString(),
        decidedAt: row.decided_at?.toISOString() ?? null,
        decidedBy: row.decided_by_name,
        decisionReason: row.decision_reason,
      };
    });
  }
}

import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { StudentStatus } from './student-management.schemas.js';
import type { CategorySnapshot, FieldChange } from './student-management.tables.js';

/**
 * Data access for central student management (ADR 0010). Tables owned by other modules
 * (`users`, `student_profiles`, `schools`, `student_categories`, payments, exams, attempts,
 * results, proctoring) are read and written with Kysely's `sql` template (every value bound),
 * as the dashboard does (ADR 0007); the PostgreSQL integration test runs every query. Every
 * query is scoped to one organization.
 */

export interface StudentFilters {
  readonly name?: string | undefined;
  readonly email?: string | undefined;
  readonly mobile?: string | undefined;
  readonly schoolId?: string | undefined;
  readonly category?: string | undefined;
  readonly grade?: number | undefined;
  readonly status?: StudentStatus | undefined;
}

export type StudentSortField = 'name' | 'email' | 'grade' | 'registeredAt';

const SORT_SQL: Readonly<Record<StudentSortField, RawBuilder<unknown>>> = {
  name: sql`lower(sp.full_name)`,
  email: sql`u.email`,
  grade: sql`sp.grade`,
  registeredAt: sql`sp.created_at`,
};

const like = (term: string) => `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

export interface StudentRow {
  user_id: string;
  organization_id: string;
  full_name: string;
  email: string;
  mobile: string;
  user_status: string;
  email_verified: boolean;
  mobile_verified: boolean;
  school_id: string | null;
  school_name: string | null;
  school_code: string | null;
  school_name_other: string | null;
  category_id: string | null;
  category_name: string | null;
  category_status: 'ASSIGNED' | 'PENDING_REVIEW';
  category_review_reason: string | null;
  grade: number;
  date_of_birth: string;
  age_at_registration: number;
  gender: string;
  parent_guardian_name: string;
  address: string;
  created_at: Date;
  updated_at: Date;
  registration_date: string;
  deactivated_at: Date | null;
  deactivation_reason: string | null;
  deactivated_by_name: string | null;
  status_before_deactivation: 'ACTIVE' | 'PENDING_PAYMENT' | null;
  merged_into_user_id: string | null;
  merged_into_name: string | null;
  merged_at: Date | null;
  pending_request_id: string | null;
}

const STUDENT_SELECT = sql`
  sp.user_id, sp.organization_id, sp.full_name, u.email, u.mobile, u.status as user_status,
  u.email_verified, u.mobile_verified, sp.school_id, s.name as school_name, s.code as school_code,
  sp.school_name_other, sp.category_id, c.name as category_name, sp.category_status,
  sp.category_review_reason, sp.grade, to_char(sp.date_of_birth, 'YYYY-MM-DD') as date_of_birth,
  sp.age_at_registration, sp.gender, sp.parent_guardian_name, sp.address, sp.created_at,
  greatest(sp.updated_at, u.updated_at) as updated_at,
  to_char((sp.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as registration_date,
  sp.deactivated_at, sp.deactivation_reason, dby.display_name as deactivated_by_name,
  sp.status_before_deactivation, sp.merged_into_user_id, mi.full_name as merged_into_name,
  sp.merged_at,
  (select r.id from profile_change_requests r
    where r.student_id = sp.user_id and r.status = 'PENDING') as pending_request_id
`;

const STUDENT_FROM = sql`
  from student_profiles sp
  join users u on u.id = sp.user_id
  left join schools s on s.id = sp.school_id and s.organization_id = sp.organization_id
  left join student_categories c on c.id = sp.category_id
  left join users dby on dby.id = sp.deactivated_by
  left join student_profiles mi on mi.user_id = sp.merged_into_user_id
`;

function whereClause(organizationId: string, filters: StudentFilters): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [sql`sp.organization_id = ${organizationId}`];
  if (filters.name) parts.push(sql`lower(sp.full_name) like lower(${like(filters.name)})`);
  if (filters.email) parts.push(sql`u.email like lower(${like(filters.email)})`);
  if (filters.mobile) {
    const digits = filters.mobile.replace(/\D/g, '');
    if (digits !== '') parts.push(sql`u.mobile like ${like(digits)}`);
  }
  if (filters.schoolId) parts.push(sql`sp.school_id = ${filters.schoolId}`);
  if (filters.category === 'PENDING_REVIEW') parts.push(sql`sp.category_status = 'PENDING_REVIEW'`);
  else if (filters.category) parts.push(sql`sp.category_id = ${filters.category}`);
  if (filters.grade !== undefined) parts.push(sql`sp.grade = ${filters.grade}`);
  switch (filters.status) {
    case 'ACTIVE':
      parts.push(sql`u.status = 'ACTIVE' and sp.merged_into_user_id is null`);
      break;
    case 'PENDING_PAYMENT':
      parts.push(sql`u.status = 'PENDING_PAYMENT' and sp.merged_into_user_id is null`);
      break;
    case 'DEACTIVATED':
      parts.push(sql`u.status in ('DISABLED', 'SUSPENDED') and sp.merged_into_user_id is null`);
      break;
    case 'MERGED':
      parts.push(sql`sp.merged_into_user_id is not null`);
      break;
    default:
      break;
  }
  return sql.join(parts, sql` and `);
}

export class StudentManagementRepository {
  constructor(private readonly db: DbExecutor) {}

  async search(
    organizationId: string,
    filters: StudentFilters,
    sort: readonly { field: StudentSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ): Promise<StudentRow[]> {
    const order = sql.join(
      [
        ...sort.map(({ field, direction }) =>
          direction === 'asc' ? sql`${SORT_SQL[field]} asc` : sql`${SORT_SQL[field]} desc`,
        ),
        sql`sp.user_id`,
      ],
      sql`, `,
    );
    const { rows } = await sql<StudentRow>`
      select ${STUDENT_SELECT} ${STUDENT_FROM}
      where ${whereClause(organizationId, filters)}
      order by ${order}
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return rows;
  }

  async count(organizationId: string, filters: StudentFilters): Promise<number> {
    const { rows } = await sql<{ total: string }>`
      select count(*) as total from student_profiles sp join users u on u.id = sp.user_id
      where ${whereClause(organizationId, filters)}
    `.execute(this.db);
    return Number(rows[0]?.total ?? 0);
  }

  async find(organizationId: string, id: string): Promise<StudentRow | undefined> {
    const { rows } = await sql<StudentRow>`
      select ${STUDENT_SELECT} ${STUDENT_FROM}
      where sp.organization_id = ${organizationId} and sp.user_id = ${id}
    `.execute(this.db);
    return rows[0];
  }

  /** Locks the profile and the user row of the student until the transaction ends. */
  async lock(organizationId: string, ids: readonly string[]): Promise<void> {
    // A fixed order, so two merges of the same pair cannot deadlock.
    const sorted = [...ids].sort();
    await sql`
      select sp.user_id from student_profiles sp join users u on u.id = sp.user_id
      where sp.organization_id = ${organizationId} and sp.user_id in (${sql.join(sorted)})
      order by sp.user_id
      for update of sp, u
    `.execute(this.db);
  }

  async categories(organizationId: string) {
    const { rows } = await sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active from student_categories
      where organization_id = ${organizationId} order by priority, name
    `.execute(this.db);
    return rows;
  }

  async categoryName(id: string): Promise<string | null> {
    const { rows } = await sql<{ name: string }>`
      select name from student_categories where id = ${id}
    `.execute(this.db);
    return rows[0]?.name ?? null;
  }

  async updateProfile(
    id: string,
    values: {
      dateOfBirth: string;
      ageAtRegistration: number;
      grade: number;
      schoolId: string | null;
      schoolNameOther: string | null;
      category: { id: string | null; status: string; reviewReason: string | null };
    },
  ): Promise<void> {
    await sql`
      update student_profiles set
        date_of_birth = ${values.dateOfBirth}, age_at_registration = ${values.ageAtRegistration},
        grade = ${values.grade}, school_id = ${values.schoolId},
        school_name_other = ${values.schoolNameOther}, category_id = ${values.category.id},
        category_status = ${values.category.status},
        category_review_reason = ${values.category.reviewReason}
      where user_id = ${id}
    `.execute(this.db);
    // `users.school_id` mirrors the profile's school (data scope of the account).
    await sql`update users set school_id = ${values.schoolId} where id = ${id}`.execute(this.db);
  }

  async recordProfileChange(values: {
    organizationId: string;
    studentId: string;
    source: 'ADMIN_EDIT' | 'CHANGE_REQUEST';
    changeRequestId: string | null;
    changes: readonly FieldChange[];
    categoryBefore: CategorySnapshot;
    categoryAfter: CategorySnapshot;
    reason: string;
    changedBy: string;
  }): Promise<void> {
    await this.db
      .insertInto('student_profile_changes')
      .values({
        organization_id: values.organizationId,
        student_id: values.studentId,
        source: values.source,
        change_request_id: values.changeRequestId,
        changes: JSON.stringify(values.changes),
        category_before: JSON.stringify(values.categoryBefore),
        category_after: JSON.stringify(values.categoryAfter),
        reason: values.reason,
        changed_by: values.changedBy,
      })
      .execute();
  }

  async profileChanges(studentId: string, limit: number) {
    return this.db
      .selectFrom('student_profile_changes')
      .leftJoin('users', 'users.id', 'student_profile_changes.changed_by')
      .select([
        'student_profile_changes.id',
        'student_profile_changes.source',
        'student_profile_changes.change_request_id',
        'student_profile_changes.changes',
        'student_profile_changes.category_before',
        'student_profile_changes.category_after',
        'student_profile_changes.reason',
        'student_profile_changes.changed_by',
        'student_profile_changes.created_at',
        'users.display_name as changed_by_name',
      ])
      .where('student_profile_changes.student_id', '=', studentId)
      .orderBy('student_profile_changes.created_at', 'desc')
      .limit(limit)
      .execute();
  }

  async deactivate(
    id: string,
    values: { by: string; reason: string; previous: 'ACTIVE' | 'PENDING_PAYMENT'; at: Date },
  ): Promise<void> {
    await sql`update users set status = 'DISABLED' where id = ${id}`.execute(this.db);
    await sql`
      update student_profiles set deactivated_at = ${values.at}, deactivated_by = ${values.by},
        deactivation_reason = ${values.reason}, status_before_deactivation = ${values.previous}
      where user_id = ${id}
    `.execute(this.db);
  }

  async reactivate(id: string, status: 'ACTIVE' | 'PENDING_PAYMENT'): Promise<void> {
    await sql`update users set status = ${status} where id = ${id}`.execute(this.db);
    await sql`
      update student_profiles set deactivated_at = null, deactivated_by = null,
        deactivation_reason = null, status_before_deactivation = null
      where user_id = ${id}
    `.execute(this.db);
  }

  // --- sections (newest first; `limit + 1` rows tell whether the list was cut) ------------

  async payments(organizationId: string, studentId: string, limit: number) {
    const { rows } = await sql<{
      id: string;
      purpose: string;
      exam_id: string | null;
      exam_code: string | null;
      exam_title: string | null;
      amount: string;
      amount_refunded: string;
      currency: string;
      status: string;
      provider: string;
      paid_at: Date | null;
      created_at: Date;
    }>`
      select p.id, p.purpose, e.id as exam_id, e.code as exam_code, e.title as exam_title,
        p.amount::text as amount, p.amount_refunded::text as amount_refunded, p.currency,
        p.status, p.provider, p.paid_at, p.created_at
      from payments p
      left join exam_registrations er on er.id = p.exam_registration_id
      left join exams e on e.id = er.exam_id
      where p.organization_id = ${organizationId} and p.student_id = ${studentId}
      order by p.created_at desc, p.id
      limit ${limit + 1}
    `.execute(this.db);
    return rows;
  }

  async attempts(organizationId: string, studentId: string, limit: number) {
    const { rows } = await sql<{
      id: string;
      exam_id: string;
      exam_code: string;
      exam_title: string;
      attempt_number: number;
      status: string;
      started_at: Date;
      submitted_at: Date | null;
      disqualified_reason: string | null;
    }>`
      select a.id, e.id as exam_id, e.code as exam_code, e.title as exam_title,
        a.attempt_number, a.status, a.started_at, a.submitted_at, a.disqualified_reason
      from exam_attempts a join exams e on e.id = a.exam_id
      where a.organization_id = ${organizationId} and a.student_id = ${studentId}
      order by a.started_at desc, a.id
      limit ${limit + 1}
    `.execute(this.db);
    return rows;
  }

  async results(organizationId: string, studentId: string, limit: number) {
    const { rows } = await sql<{
      id: string;
      exam_id: string;
      exam_code: string;
      exam_title: string;
      attempt_id: string;
      marks_obtained: string;
      total_marks: string;
      percentage: string;
      rank: number | null;
      percentile: string | null;
      grade: string | null;
      outcome: string;
      status: string;
      published_at: Date | null;
    }>`
      select r.id, e.id as exam_id, e.code as exam_code, e.title as exam_title, r.attempt_id,
        r.marks_obtained::text as marks_obtained, r.total_marks::text as total_marks,
        r.percentage::text as percentage, r.rank, r.percentile::text as percentile, r.grade,
        r.outcome, r.status, r.published_at
      from results r join exams e on e.id = r.exam_id
      where r.organization_id = ${organizationId} and r.student_id = ${studentId}
      order by r.computed_at desc, r.id
      limit ${limit + 1}
    `.execute(this.db);
    return rows;
  }

  async flaggedSnapshots(organizationId: string, studentId: string, limit: number) {
    const { rows } = await sql<{
      id: string;
      attempt_id: string;
      exam_id: string;
      exam_code: string;
      exam_title: string;
      captured_at: Date;
      flags: string[];
      review_status: string;
      review_note: string | null;
    }>`
      select ps.id, ps.attempt_id, e.id as exam_id, e.code as exam_code, e.title as exam_title,
        ps.captured_at, ps.flags, ps.review_status, ps.review_note
      from proctoring_snapshots ps
      join exam_attempts a on a.id = ps.attempt_id
      join exams e on e.id = a.exam_id
      where ps.organization_id = ${organizationId} and a.student_id = ${studentId}
        and cardinality(ps.flags) > 0
      order by ps.captured_at desc, ps.id
      limit ${limit + 1}
    `.execute(this.db);
    return rows;
  }

  async proctoringEvents(organizationId: string, studentId: string, limit: number) {
    const { rows } = await sql<{
      id: string;
      attempt_id: string;
      exam_id: string;
      exam_code: string;
      exam_title: string;
      event_type: string;
      severity: string;
      occurred_at: Date;
    }>`
      select pe.id, pe.attempt_id, e.id as exam_id, e.code as exam_code, e.title as exam_title,
        pe.event_type, pe.severity, pe.occurred_at
      from proctoring_events pe
      join exam_attempts a on a.id = pe.attempt_id
      join exams e on e.id = a.exam_id
      where pe.organization_id = ${organizationId} and a.student_id = ${studentId}
      order by pe.occurred_at desc, pe.id
      limit ${limit + 1}
    `.execute(this.db);
    return rows;
  }
}

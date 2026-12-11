import { sql } from 'kysely';

import type { SortField } from '../../common/http/pagination.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { Phase } from './exam-scheduling.rules.js';
import type {
  AssignmentSortField,
  EventSortField,
  ListAssignmentsQuery,
} from './exam-scheduling.schemas.js';
import type { ScheduleChangeKind, SlotStoredStatus } from './exam-scheduling.tables.js';

/** One exam event with its template, category, level and counts (counts arrive as strings). */
export interface EventRow {
  id: string;
  code: string;
  name: string;
  status: string;
  category_id: string;
  category_name: string;
  exam_level_id: string;
  level_name: string;
  level_sequence: number;
  starts_at: Date | null;
  ends_at: Date | null;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  allocation_mode: 'ADMIN_ASSIGNED' | 'SELF_SELECT';
  duration_minutes: number;
  total_marks: string;
  pass_marks: string | null;
  fee_amount: string;
  age_min: number | null;
  age_max: number | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  created_at: Date;
  updated_at: Date;
  template_version_id: string | null;
  template_id: string | null;
  template_version: number | null;
  template_name: string | null;
  template_type: 'PRACTICE' | 'ACTUAL' | null;
  template_status: 'DRAFT' | 'PUBLISHED' | null;
  slot_count: string;
  capacity: string;
  registered_count: string;
  assigned_count: string;
  available_slot_count: string;
}

export interface SlotRow {
  id: string;
  exam_id: string;
  label: string | null;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  status: SlotStoredStatus;
  updated_at: Date;
  registered_count: string;
}

export interface StudentRow {
  student_id: string;
  full_name: string;
  grade: number;
  school_id: string | null;
  school_name: string | null;
  category_id: string | null;
  category_status: string;
  dob: string;
  deactivated_at: Date | null;
  user_status: string;
  email: string;
  registration_id: string | null;
  registration_status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | null;
  slot_id: string | null;
}

export interface AssignmentRow {
  registration_id: string;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
  slot_id: string | null;
  slot_assigned_at: Date | null;
  slot_assigned_via: 'ADMIN' | 'SCHOOL' | 'STUDENT' | null;
  school_id: string | null;
  school_name: string | null;
  student_id: string;
  full_name: string;
  grade: number;
  slot_label: string | null;
  slot_starts_at: Date | null;
  slot_ends_at: Date | null;
  slot_status: SlotStoredStatus | null;
  slot_capacity: number | null;
  slot_registered: string | null;
}

export interface StudentRegistrationRow {
  exam_id: string;
  registration_id: string;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED';
  slot_assigned_at: Date | null;
  slot_id: string | null;
  slot_label: string | null;
  slot_starts_at: Date | null;
  slot_ends_at: Date | null;
  slot_capacity: number | null;
  slot_status: SlotStoredStatus | null;
  slot_registered: string | null;
}

export interface RecipientRow {
  registration_id: string;
  student_id: string;
  full_name: string;
  email: string;
  school_id: string | null;
  school_name: string | null;
  slot_label: string | null;
  slot_starts_at: Date | null;
  slot_ends_at: Date | null;
}

export interface TemplateVersionRow {
  id: string;
  category_id: string;
  exam_level_id: string;
  status: string;
  template_type: string;
  duration_minutes: number;
  overall_pass_percentage: string | null;
  total_marks: string;
}

export interface LockedEvent {
  id: string;
  code: string;
  title: string;
  status: string;
  category_id: string;
  exam_level_id: string;
  starts_at: Date | null;
  ends_at: Date | null;
  registration_opens_at: Date | null;
  registration_closes_at: Date | null;
  allocation_mode: 'ADMIN_ASSIGNED' | 'SELF_SELECT';
  fee_amount: string;
  age_min: number | null;
  age_max: number | null;
  template_version_id: string | null;
  duration_minutes: number;
  total_marks: string;
  pass_marks: string | null;
  updated_at: Date;
}

export interface EventFilters {
  readonly q?: string | undefined;
  readonly categoryId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly phase?: Phase | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  /** School admins never see drafts. */
  readonly hideDrafts: boolean;
}

const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

const EVENT_SELECT = sql`
  select e.id, e.code, e.title as name, e.status, e.category_id, c.name as category_name,
    e.exam_level_id, l.name as level_name, l.sequence as level_sequence,
    e.starts_at, e.ends_at, e.registration_opens_at, e.registration_closes_at,
    e.allocation_mode, e.duration_minutes, e.total_marks, e.pass_marks, e.fee_amount,
    e.age_min, e.age_max, e.cancelled_at, e.cancel_reason, e.created_at, e.updated_at,
    e.template_version_id, tv.template_id, tv.version_number as template_version,
    tv.name as template_name, tv.template_type, tv.status as template_status,
    (select count(*) from exam_slots s where s.exam_id = e.id) as slot_count,
    (select coalesce(sum(s.capacity), 0) from exam_slots s
      where s.exam_id = e.id and s.status = 'OPEN') as capacity,
    (select count(*) from exam_registrations r
      where r.exam_id = e.id and r.status <> 'CANCELLED') as registered_count,
    (select count(*) from exam_registrations r
      where r.exam_id = e.id and r.status <> 'CANCELLED' and r.slot_id is not null) as assigned_count,
    (select count(*) from exam_slots s
      where s.exam_id = e.id and s.status = 'OPEN'
        and s.capacity > (select count(*) from exam_registrations r
          where r.slot_id = s.id and r.status <> 'CANCELLED')) as available_slot_count
  from exams e
  inner join student_categories c on c.id = e.category_id
  inner join exam_levels l on l.id = e.exam_level_id
  left join exam_template_versions tv on tv.id = e.template_version_id
`;

/** SQL twin of `derivePhase` (exam-scheduling.rules.ts); keep the two in step. */
const phaseSql = (now: Date) => sql`
  case
    when e.status = 'DRAFT' then 'DRAFT'
    when e.status = 'CANCELLED' then 'CANCELLED'
    when e.status not in ('PUBLISHED', 'SCHEDULED') then 'COMPLETED'
    when e.ends_at is not null and e.ends_at <= ${now} then 'COMPLETED'
    when e.starts_at is not null and e.starts_at <= ${now} then 'IN_PROGRESS'
    when e.registration_closes_at is not null and e.registration_closes_at <= ${now}
      then 'REGISTRATION_CLOSED'
    when e.registration_opens_at is not null and e.registration_opens_at > ${now} then 'SCHEDULED'
    else 'REGISTRATION_OPEN'
  end
`;

const EVENT_SORT: Readonly<Record<EventSortField, string>> = {
  name: 'lower(e.title)',
  startsAt: 'e.starts_at',
  registrationClosesAt: 'e.registration_closes_at',
  createdAt: 'e.created_at',
};
const ASSIGNMENT_SORT: Readonly<Record<AssignmentSortField, string>> = {
  studentName: 'lower(sp.full_name)',
  assignedAt: 'r.slot_assigned_at',
};

const SLOT_SELECT = sql`
  select s.id, s.exam_id, s.label, s.starts_at, s.ends_at, s.capacity, s.status, s.updated_at,
    (select count(*) from exam_registrations r
      where r.slot_id = s.id and r.status <> 'CANCELLED') as registered_count
  from exam_slots s
`;

const idList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}`));

/** Data access for exam scheduling. Every query is scoped to one organization. */
export class ExamSchedulingRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- reference data -------------------------------------------------------------------------

  async activeCategories(organizationId: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('name')
      .execute();
  }

  async activeLevels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'name', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sequence')
      .execute();
  }

  findCategory(organizationId: string, id: string) {
    return this.db
      .selectFrom('student_categories')
      .select(['id', 'name', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  findLevel(organizationId: string, id: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['id', 'is_active'])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .executeTakeFirst();
  }

  async findTemplateVersion(
    organizationId: string,
    id: string,
  ): Promise<TemplateVersionRow | undefined> {
    const result = await sql<TemplateVersionRow>`
      select v.id, v.category_id, v.exam_level_id, v.status, v.template_type,
        v.duration_minutes, v.overall_pass_percentage,
        (select coalesce(sum(s.question_count * s.marks_per_question), 0)
          from exam_template_sections s where s.version_id = v.id) as total_marks
      from exam_template_versions v
      where v.organization_id = ${organizationId} and v.id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- events ---------------------------------------------------------------------------------

  async findEvent(organizationId: string, id: string): Promise<EventRow | undefined> {
    const result = await sql<EventRow>`
      ${EVENT_SELECT} where e.organization_id = ${organizationId} and e.id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  async listEvents(
    organizationId: string,
    filters: EventFilters,
    sort: readonly SortField<EventSortField>[],
    now: Date,
    page: { limit: number; offset: number },
  ): Promise<{ rows: EventRow[]; total: number }> {
    const parts = [sql`e.organization_id = ${organizationId}`];
    if (filters.hideDrafts) parts.push(sql`e.status <> 'DRAFT'`);
    if (filters.q !== undefined) {
      const pattern = likePattern(filters.q);
      parts.push(sql`(e.title ilike ${pattern} or e.code ilike ${pattern})`);
    }
    if (filters.categoryId !== undefined) parts.push(sql`e.category_id = ${filters.categoryId}`);
    if (filters.examLevelId !== undefined) {
      parts.push(sql`e.exam_level_id = ${filters.examLevelId}`);
    }
    if (filters.phase !== undefined) parts.push(sql`(${phaseSql(now)}) = ${filters.phase}`);
    if (filters.from !== undefined) parts.push(sql`e.starts_at >= ${filters.from}`);
    if (filters.to !== undefined) parts.push(sql`e.starts_at <= ${filters.to}`);
    const where = sql.join(parts, sql` and `);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(
          `${EVENT_SORT[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'} nulls last`,
        ),
      ),
      sql`e.id`,
    ]);
    const [rows, count] = await Promise.all([
      sql<EventRow>`
        ${EVENT_SELECT} where ${where} order by ${order}
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total from exams e where ${where}`.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /** Events a student may see: their category's live events, plus any they registered for. */
  async listStudentEvents(
    organizationId: string,
    student: { id: string; categoryId: string | null },
    now: Date,
    page: { limit: number; offset: number },
    eventId?: string,
  ): Promise<{ rows: EventRow[]; total: number }> {
    const parts = [
      sql`e.organization_id = ${organizationId}`,
      sql`e.status <> 'DRAFT'`,
      sql`(
        exists (select 1 from exam_registrations r
          where r.exam_id = e.id and r.student_id = ${student.id})
        or (${student.categoryId}::uuid is not null and e.category_id = ${student.categoryId}::uuid
          and (
            (e.status in ('PUBLISHED', 'SCHEDULED')
              and (e.ends_at is null or e.ends_at > ${now}))
            or (e.status = 'CANCELLED' and e.ends_at > ${now})
          ))
      )`,
    ];
    if (eventId !== undefined) parts.push(sql`e.id = ${eventId}`);
    const where = sql.join(parts, sql` and `);
    const [rows, count] = await Promise.all([
      sql<EventRow>`
        ${EVENT_SELECT} where ${where} order by e.starts_at asc nulls last, e.id
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total from exams e where ${where}`.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  /** Locks the exam row: `update` for changes of the event, `share` for bookings. */
  lockEvent(
    organizationId: string,
    id: string,
    mode: 'update' | 'share',
  ): Promise<LockedEvent | undefined> {
    const query = this.db
      .selectFrom('exams')
      .select([
        'id',
        'code',
        'title',
        'status',
        'category_id',
        'exam_level_id',
        'starts_at',
        'ends_at',
        'registration_opens_at',
        'registration_closes_at',
        'allocation_mode',
        'fee_amount',
        'age_min',
        'age_max',
        'template_version_id',
        'duration_minutes',
        'total_marks',
        'pass_marks',
        'updated_at',
      ])
      .where('organization_id', '=', organizationId)
      .where('id', '=', id);
    return (mode === 'update' ? query.forUpdate() : query.forShare()).executeTakeFirst();
  }

  async insertEvent(values: {
    organization_id: string;
    category_id: string;
    exam_level_id: string;
    code: string;
    title: string;
    starts_at: Date;
    ends_at: Date;
    registration_opens_at: Date | null;
    registration_closes_at: Date;
    allocation_mode: 'ADMIN_ASSIGNED' | 'SELF_SELECT';
    duration_minutes: number;
    total_marks: number;
    pass_marks: number | null;
    template_version_id: string;
    created_by: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('exams')
      .values({ ...values, status: 'DRAFT', updated_by: values.created_by })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateEvent(
    organizationId: string,
    id: string,
    values: {
      title?: string;
      category_id?: string;
      exam_level_id?: string;
      starts_at?: Date;
      ends_at?: Date;
      registration_opens_at?: Date | null;
      registration_closes_at?: Date;
      allocation_mode?: 'ADMIN_ASSIGNED' | 'SELF_SELECT';
      duration_minutes?: number;
      total_marks?: number;
      pass_marks?: number | null;
      template_version_id?: string;
      status?: 'PUBLISHED' | 'CANCELLED';
      published_at?: Date;
      published_by?: string;
      cancelled_at?: Date;
      cancelled_by?: string;
      cancel_reason?: string;
      updated_by: string;
    },
  ): Promise<void> {
    await this.db
      .updateTable('exams')
      .set(values)
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .execute();
  }

  // --- slots ----------------------------------------------------------------------------------

  async slotsOf(examId: string): Promise<SlotRow[]> {
    const result = await sql<SlotRow>`
      ${SLOT_SELECT} where s.exam_id = ${examId} order by s.starts_at, s.id
    `.execute(this.db);
    return result.rows;
  }

  async findSlot(examId: string, slotId: string): Promise<SlotRow | undefined> {
    const result = await sql<SlotRow>`
      ${SLOT_SELECT} where s.exam_id = ${examId} and s.id = ${slotId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Locks one slot row, so bookings of the slot run one at a time. */
  lockSlot(organizationId: string, examId: string, slotId: string) {
    return this.db
      .selectFrom('exam_slots')
      .select([
        'id',
        'exam_id',
        'label',
        'starts_at',
        'ends_at',
        'capacity',
        'status',
        'updated_at',
      ])
      .where('organization_id', '=', organizationId)
      .where('exam_id', '=', examId)
      .where('id', '=', slotId)
      .forUpdate()
      .executeTakeFirst();
  }

  async countRegistered(slotId: string): Promise<number> {
    const row = await this.db
      .selectFrom('exam_registrations')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('slot_id', '=', slotId)
      .where('status', '<>', 'CANCELLED')
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async countReferences(slotId: string): Promise<number> {
    const row = await this.db
      .selectFrom('exam_registrations')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('slot_id', '=', slotId)
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async openSlotCount(examId: string): Promise<number> {
    const row = await this.db
      .selectFrom('exam_slots')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('exam_id', '=', examId)
      .where('status', '=', 'OPEN')
      .executeTakeFirstOrThrow();
    return Number(row.total);
  }

  async insertSlot(values: {
    organization_id: string;
    exam_id: string;
    label: string | null;
    starts_at: Date;
    ends_at: Date;
    capacity: number;
    created_by: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('exam_slots')
      .values({ ...values, updated_by: values.created_by })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateSlot(
    id: string,
    values: {
      label?: string | null;
      starts_at?: Date;
      ends_at?: Date;
      capacity?: number;
      status?: SlotStoredStatus;
      updated_by: string;
    },
  ): Promise<void> {
    await this.db.updateTable('exam_slots').set(values).where('id', '=', id).execute();
  }

  async deleteSlot(id: string): Promise<void> {
    await this.db.deleteFrom('exam_slots').where('id', '=', id).execute();
  }

  async cancelSlots(examId: string, userId: string): Promise<void> {
    await this.db
      .updateTable('exam_slots')
      .set({ status: 'CANCELLED', updated_by: userId })
      .where('exam_id', '=', examId)
      .where('status', '=', 'OPEN')
      .execute();
  }

  // --- students and registrations -------------------------------------------------------------

  private studentSelect(examId: string | null) {
    return sql`
      select sp.user_id as student_id, sp.full_name, sp.grade, sp.school_id, sc.name as school_name,
        sp.category_id, sp.category_status, to_char(sp.date_of_birth, 'YYYY-MM-DD') as dob,
        sp.deactivated_at, u.status as user_status, u.email,
        r.id as registration_id, r.status as registration_status, r.slot_id
      from student_profiles sp
      inner join users u on u.id = sp.user_id
      left join schools sc on sc.id = sp.school_id
      left join exam_registrations r on r.exam_id = ${examId} and r.student_id = sp.user_id
    `;
  }

  /** The given students that exist in the caller's scope (a school admin: their school). */
  async studentsByIds(
    organizationId: string,
    examId: string | null,
    ids: readonly string[],
    schoolId: string | null,
  ): Promise<StudentRow[]> {
    if (ids.length === 0) return [];
    const parts = [
      sql`sp.organization_id = ${organizationId}`,
      sql`sp.user_id in (${idList(ids)})`,
    ];
    if (schoolId !== null) parts.push(sql`sp.school_id = ${schoolId}`);
    const result = await sql<StudentRow>`
      ${this.studentSelect(examId)} where ${sql.join(parts, sql` and `)}
    `.execute(this.db);
    return result.rows;
  }

  /** One student; `examId` null leaves the registration columns empty. */
  /** The organization a student belongs to (a student session carries no tenant scope). */
  async studentOrganization(userId: string): Promise<string | undefined> {
    const row = await this.db
      .selectFrom('student_profiles')
      .select('organization_id')
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return row?.organization_id;
  }

  async studentById(
    organizationId: string,
    examId: string | null,
    id: string,
  ): Promise<StudentRow | undefined> {
    return (await this.studentsByIds(organizationId, examId, [id], null))[0];
  }

  async candidates(
    organizationId: string,
    examId: string,
    categoryId: string,
    filters: { schoolId: string | null; q?: string | undefined },
    page: { limit: number; offset: number },
  ): Promise<{ rows: StudentRow[]; total: number }> {
    const parts = [
      sql`sp.organization_id = ${organizationId}`,
      sql`sp.category_id = ${categoryId}`,
    ];
    if (filters.schoolId !== null) parts.push(sql`sp.school_id = ${filters.schoolId}`);
    if (filters.q !== undefined) parts.push(sql`sp.full_name ilike ${likePattern(filters.q)}`);
    const where = sql.join(parts, sql` and `);
    const [rows, count] = await Promise.all([
      sql<StudentRow>`
        ${this.studentSelect(examId)} where ${where}
        order by lower(sp.full_name), sp.user_id limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`
        select count(*) as total from student_profiles sp where ${where}
      `.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  findRegistration(examId: string, studentId: string) {
    return this.db
      .selectFrom('exam_registrations')
      .select(['id', 'status', 'slot_id', 'school_id', 'confirmed_at'])
      .where('exam_id', '=', examId)
      .where('student_id', '=', studentId)
      .forUpdate()
      .executeTakeFirst();
  }

  lockRegistration(organizationId: string, examId: string, registrationId: string) {
    return this.db
      .selectFrom('exam_registrations')
      .select(['id', 'status', 'slot_id', 'school_id', 'student_id'])
      .where('organization_id', '=', organizationId)
      .where('exam_id', '=', examId)
      .where('id', '=', registrationId)
      .forUpdate()
      .executeTakeFirst();
  }

  async insertRegistration(values: {
    organization_id: string;
    school_id: string | null;
    exam_id: string;
    student_id: string;
    status: 'PENDING_PAYMENT' | 'CONFIRMED';
    confirmed_at: Date | null;
    slot_id: string;
    slot_assigned_at: Date;
    slot_assigned_by: string;
    slot_assigned_via: 'ADMIN' | 'SCHOOL' | 'STUDENT';
  }): Promise<string> {
    const row = await this.db
      .insertInto('exam_registrations')
      .values(values)
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async bookRegistration(
    id: string,
    values: {
      status?: 'PENDING_PAYMENT' | 'CONFIRMED';
      confirmed_at?: Date | null;
      cancelled_at?: null;
      cancel_reason?: null;
      slot_id: string;
      slot_assigned_at: Date;
      slot_assigned_by: string;
      slot_assigned_via: 'ADMIN' | 'SCHOOL' | 'STUDENT';
    },
  ): Promise<void> {
    await this.db.updateTable('exam_registrations').set(values).where('id', '=', id).execute();
  }

  async registrationIdsOfSlot(slotId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('exam_registrations')
      .select('id')
      .where('slot_id', '=', slotId)
      .where('status', '<>', 'CANCELLED')
      .execute();
    return rows.map((row) => row.id);
  }

  /** A student's own registrations of the given exams, with the booked slot. */
  async registrationsOfStudent(
    studentId: string,
    examIds: readonly string[],
  ): Promise<StudentRegistrationRow[]> {
    if (examIds.length === 0) return [];
    const result = await sql<StudentRegistrationRow>`
      select r.exam_id, r.id as registration_id, r.status, r.slot_assigned_at,
        s.id as slot_id, s.label as slot_label, s.starts_at as slot_starts_at,
        s.ends_at as slot_ends_at, s.capacity as slot_capacity, s.status as slot_status,
        (select count(*) from exam_registrations x
          where x.slot_id = s.id and x.status <> 'CANCELLED') as slot_registered
      from exam_registrations r
      left join exam_slots s on s.id = r.slot_id
      where r.student_id = ${studentId} and r.exam_id in (${idList(examIds)})
    `.execute(this.db);
    return result.rows;
  }

  async affectedCounts(examId: string): Promise<{ students: number; schools: number }> {
    const result = await sql<{ students: string; schools: string }>`
      select count(*) as students, count(distinct school_id) as schools
      from exam_registrations where exam_id = ${examId} and status <> 'CANCELLED'
    `.execute(this.db);
    return {
      students: Number(result.rows[0]?.students ?? 0),
      schools: Number(result.rows[0]?.schools ?? 0),
    };
  }

  /** Students with a non-cancelled registration (optionally only the given registrations). */
  async recipients(examId: string, registrationIds?: readonly string[]): Promise<RecipientRow[]> {
    if (registrationIds?.length === 0) return [];
    const filter =
      registrationIds === undefined ? sql`` : sql`and r.id in (${idList(registrationIds)})`;
    const result = await sql<RecipientRow>`
      select r.id as registration_id, sp.user_id as student_id, sp.full_name, u.email,
        r.school_id, sc.name as school_name,
        s.label as slot_label, s.starts_at as slot_starts_at, s.ends_at as slot_ends_at
      from exam_registrations r
      inner join student_profiles sp on sp.user_id = r.student_id
      inner join users u on u.id = r.student_id
      left join schools sc on sc.id = r.school_id
      left join exam_slots s on s.id = r.slot_id
      where r.exam_id = ${examId} and r.status <> 'CANCELLED' ${filter}
      order by r.created_at, r.id
    `.execute(this.db);
    return result.rows;
  }

  async schoolAdmins(
    organizationId: string,
    schoolIds: readonly string[],
  ): Promise<{ user_id: string; school_id: string }[]> {
    if (schoolIds.length === 0) return [];
    const result = await sql<{ user_id: string; school_id: string }>`
      select u.id as user_id, u.school_id
      from users u
      inner join user_roles ur on ur.user_id = u.id and ur.role_code = 'SCHOOL_ADMIN'
      where u.organization_id = ${organizationId} and u.status = 'ACTIVE'
        and u.school_id in (${idList(schoolIds)})
      order by u.id
    `.execute(this.db);
    return result.rows;
  }

  async assignments(
    organizationId: string,
    examId: string,
    filters: Pick<ListAssignmentsQuery, 'q' | 'slotId' | 'status'> & { schoolId: string | null },
    sort: readonly SortField<AssignmentSortField>[],
    page: { limit: number; offset: number },
    registrationId?: string,
  ): Promise<{ rows: AssignmentRow[]; total: number }> {
    const parts = [sql`r.organization_id = ${organizationId}`, sql`r.exam_id = ${examId}`];
    if (filters.schoolId !== null) parts.push(sql`r.school_id = ${filters.schoolId}`);
    if (filters.q !== undefined) parts.push(sql`sp.full_name ilike ${likePattern(filters.q)}`);
    if (filters.slotId !== undefined) parts.push(sql`r.slot_id = ${filters.slotId}`);
    if (filters.status !== undefined) parts.push(sql`r.status = ${filters.status}`);
    if (registrationId !== undefined) parts.push(sql`r.id = ${registrationId}`);
    const where = sql.join(parts, sql` and `);
    const order = sql.join([
      ...sort.map((item) =>
        sql.raw(
          `${ASSIGNMENT_SORT[item.field]} ${item.direction === 'desc' ? 'desc' : 'asc'} nulls last`,
        ),
      ),
      sql`r.id`,
    ]);
    const from = sql`
      from exam_registrations r
      inner join student_profiles sp on sp.user_id = r.student_id
      left join schools sc on sc.id = r.school_id
      left join exam_slots s on s.id = r.slot_id
    `;
    const [rows, count] = await Promise.all([
      sql<AssignmentRow>`
        select r.id as registration_id, r.status, r.slot_id, r.slot_assigned_at,
          r.slot_assigned_via, r.school_id, sc.name as school_name, sp.user_id as student_id,
          sp.full_name, sp.grade, s.label as slot_label, s.starts_at as slot_starts_at,
          s.ends_at as slot_ends_at, s.status as slot_status, s.capacity as slot_capacity,
          (select count(*) from exam_registrations x
            where x.slot_id = s.id and x.status <> 'CANCELLED') as slot_registered
        ${from} where ${where} order by ${order} limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: string }>`select count(*) as total ${from} where ${where}`.execute(this.db),
    ]);
    return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
  }

  // --- history --------------------------------------------------------------------------------

  async insertChange(values: {
    organization_id: string;
    exam_id: string;
    kind: ScheduleChangeKind;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    reason: string | null;
    affected_students: number;
    changed_by: string;
  }): Promise<void> {
    await this.db
      .insertInto('exam_schedule_changes')
      .values({
        ...values,
        before: JSON.stringify(values.before),
        after: JSON.stringify(values.after),
      })
      .execute();
  }

  history(organizationId: string, examId: string) {
    return this.db
      .selectFrom('exam_schedule_changes')
      .select(['id', 'kind', 'changed_at', 'reason', 'affected_students', 'before', 'after'])
      .where('organization_id', '=', organizationId)
      .where('exam_id', '=', examId)
      .orderBy('changed_at', 'desc')
      .orderBy('id')
      .limit(100)
      .execute();
  }
}

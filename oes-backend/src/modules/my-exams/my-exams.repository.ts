import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import { escapeLikePattern } from './my-exams.rules.js';

/** The optional list filters, already validated. */
export interface ExamFilters {
  /** Level key, e.g. `LEVEL_1` (the exam level code, upper case, spaces and dashes as `_`). */
  readonly level?: string;
  /** The exam cycle's bounds (academic year), computed by the service from the label. */
  readonly cycle?: { readonly from: Date; readonly to: Date };
  readonly q?: string;
}

export interface Page {
  readonly limit: number;
  readonly offset: number;
}

export interface UpcomingRow {
  exam_id: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  duration_minutes: number;
  level_code: string;
  level_name: string;
  level_sequence: number;
  registration_status: string | null;
  slot_label: string | null;
  slot_starts_at: Date | null;
  slot_ends_at: Date | null;
}

export interface PastRow {
  attempt_id: string | null;
  attempt_number: number | null;
  attempt_status: string | null;
  exam_id: string;
  title: string;
  level_code: string;
  level_name: string;
  /** When the student sat the exam (attempt start), else the window start. */
  sat_at: Date | null;
  submitted_at: Date | null;
  result_published: boolean;
  score: string | null;
  maximum_marks: string | null;
  percentage: string | null;
  qualification_status: string | null;
}

export interface CalendarRow {
  exam_id: string;
  title: string;
  description: string | null;
  status: string;
  starts_at: Date | null;
  ends_at: Date | null;
  updated_at: Date;
  config_version: number;
  level_name: string;
  level_sequence: number;
  slot_starts_at: Date | null;
  slot_ends_at: Date | null;
}

/** The level key of `exam_levels.code` in SQL: the same normalization as `levelKey`. */
const LEVEL_KEY = sql`upper(regexp_replace(trim(l.code), '[[:space:]-]+', '_', 'g'))`;

/** The student's slot of the exam counts only while it is not cancelled. */
const SLOT_START = sql`case when s.status <> 'CANCELLED' then s.starts_at end`;
const SLOT_END = sql`case when s.status <> 'CANCELLED' then s.ends_at end`;
/** When the student's own window closes: the slot's end (capped by the exam's), else the exam's. */
const STUDENT_END = sql`least(e.ends_at, coalesce(${SLOT_END}, e.ends_at))`;

/**
 * Read-only queries of the "My Exams" page (docs/my-exams-api.md). Every query is keyed by the
 * signed-in student's id AND their organization: nothing here can reach another student's exam,
 * attempt or result. Pagination happens in PostgreSQL. Indexes used: `uq_exam_registrations_
 * exam_student`, `ix_exam_registrations_student_created_at`, `exam_attempts (student_id, exam_id,
 * status)`, `uq_results_attempt_id`, `uq_exam_level_eligibilities_student_target`.
 */
export class MyExamsRepository {
  constructor(private readonly db: DbExecutor) {}

  findStudent(userId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select(['user_id', 'organization_id', 'school_id', 'category_id'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }

  private filters(filters: ExamFilters): RawBuilder<unknown> {
    const parts: RawBuilder<unknown>[] = [];
    if (filters.level) parts.push(sql`and ${LEVEL_KEY} = ${filters.level}`);
    if (filters.cycle) {
      parts.push(
        sql`and e.starts_at >= ${filters.cycle.from} and e.starts_at < ${filters.cycle.to}`,
      );
    }
    if (filters.q) {
      parts.push(sql`and e.title ilike ${`%${escapeLikePattern(filters.q)}%`} escape '\\'`);
    }
    return parts.length === 0 ? sql`` : sql.join(parts, sql` `);
  }

  /**
   * Upcoming: a published exam whose window (or the student's slot) has not closed, that the
   * student is registered for (not cancelled) or holds a live next-level eligibility for, and
   * that they have not finished yet (a running attempt keeps it here; a finished one moves it to
   * the past list).
   */
  private upcomingSource(student: StudentKey, now: Date, filters: ExamFilters) {
    return sql`
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      left join exam_registrations er on er.exam_id = e.id and er.student_id = ${student.id}
      left join exam_slots s on s.id = er.slot_id
      where e.organization_id = ${student.organizationId}
        and e.status = 'PUBLISHED'
        and e.starts_at is not null
        and e.ends_at is not null
        and ${STUDENT_END} > ${now}
        and (
          (er.id is not null and er.status <> 'CANCELLED')
          or exists (
            select 1 from exam_level_eligibilities el
            where el.student_id = ${student.id} and el.target_exam_id = e.id
              and (el.status = 'PENDING'
                or (el.status = 'ELIGIBLE' and (el.expires_at is null or el.expires_at > ${now})))
          )
        )
        and (
          exists (
            select 1 from exam_attempts a
            where a.student_id = ${student.id} and a.exam_id = e.id and a.status = 'IN_PROGRESS'
          )
          or not exists (
            select 1 from exam_attempts a
            where a.student_id = ${student.id} and a.exam_id = e.id
          )
        )
        ${this.filters(filters)}
    `;
  }

  async countUpcoming(student: StudentKey, now: Date, filters: ExamFilters): Promise<number> {
    const { rows } = await sql<{ total: string }>`
      select count(*) as total ${this.upcomingSource(student, now, filters)}
    `.execute(this.db);
    return Number(rows[0]?.total ?? 0);
  }

  async listUpcoming(
    student: StudentKey,
    now: Date,
    filters: ExamFilters,
    page: Page,
  ): Promise<UpcomingRow[]> {
    const { rows } = await sql<UpcomingRow>`
      select e.id as exam_id, e.title, e.starts_at, e.ends_at, e.duration_minutes,
             l.code as level_code, l.name as level_name, l.sequence as level_sequence,
             er.status as registration_status, s.label as slot_label,
             ${SLOT_START} as slot_starts_at, ${SLOT_END} as slot_ends_at
      ${this.upcomingSource(student, now, filters)}
      order by coalesce(${SLOT_START}, e.starts_at), e.id
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return rows;
  }

  /**
   * Past: every finished attempt (one row each, kept even if the exam was rescheduled later),
   * plus each registration whose window closed without any attempt (NOT_ATTEMPTED).
   */
  private pastSource(student: StudentKey, now: Date, filters: ExamFilters) {
    return sql`
      select a.id as attempt_id, a.attempt_number, a.status as attempt_status, a.exam_id,
             a.started_at as sat_at, a.submitted_at,
             coalesce(a.submitted_at, a.started_at) as sort_at
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where a.student_id = ${student.id}
        and a.organization_id = ${student.organizationId}
        and a.status <> 'IN_PROGRESS'
        ${this.filters(filters)}
      union all
      select null, null, null, e.id, coalesce(${SLOT_START}, e.starts_at), null,
             ${STUDENT_END}
      from exam_registrations er
      join exams e on e.id = er.exam_id
      join exam_levels l on l.id = e.exam_level_id
      left join exam_slots s on s.id = er.slot_id
      where er.student_id = ${student.id}
        and er.status <> 'CANCELLED'
        and e.organization_id = ${student.organizationId}
        and e.status in ('PUBLISHED', 'CLOSED', 'ARCHIVED')
        and e.ends_at is not null
        and ${STUDENT_END} <= ${now}
        and not exists (
          select 1 from exam_attempts a2
          where a2.student_id = ${student.id} and a2.exam_id = e.id
        )
        ${this.filters(filters)}
    `;
  }

  async countPast(student: StudentKey, now: Date, filters: ExamFilters): Promise<number> {
    const { rows } = await sql<{ total: string }>`
      select count(*) as total from (${this.pastSource(student, now, filters)}) p
    `.execute(this.db);
    return Number(rows[0]?.total ?? 0);
  }

  /**
   * One page of past exams with their result. Marks, percentage and qualification come from the
   * active COMPLETED evaluation, and only when the `results` row is PUBLISHED (the rule of
   * `GET …/result`): for anything else they are null here, in SQL, and never leave the database.
   */
  async listPast(
    student: StudentKey,
    now: Date,
    filters: ExamFilters,
    page: Page,
  ): Promise<PastRow[]> {
    const { rows } = await sql<PastRow>`
      select p.attempt_id, p.attempt_number, p.attempt_status, p.exam_id, p.sat_at,
             p.submitted_at, e.title, l.code as level_code, l.name as level_name,
             (pub.attempt_id is not null) as result_published,
             pub.score, pub.maximum_marks, pub.percentage, pub.qualification_status
      from (${this.pastSource(student, now, filters)}) p
      join exams e on e.id = p.exam_id
      join exam_levels l on l.id = e.exam_level_id
      left join lateral (
        select ev.attempt_id, ev.score, ev.maximum_marks, ev.percentage, ev.qualification_status
        from results r
        join exam_evaluations ev
          on ev.attempt_id = r.attempt_id and ev.is_active and ev.status = 'COMPLETED'
        where r.attempt_id = p.attempt_id
          and r.student_id = ${student.id}
          and r.status = 'PUBLISHED'
        limit 1
      ) pub on true
      order by p.sort_at desc nulls last, p.exam_id, p.attempt_number desc nulls last
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return rows;
  }

  /** Active levels of the organization (the level filter). */
  levels(organizationId: string) {
    return this.db
      .selectFrom('exam_levels')
      .select(['code', 'name', 'sequence'])
      .where('organization_id', '=', organizationId)
      .where('is_active', '=', true)
      .orderBy('sequence')
      .execute();
  }

  /** Start times of the exams the student is linked to (the exam-cycle filter options). */
  async linkedExamStarts(student: StudentKey): Promise<Date[]> {
    const { rows } = await sql<{ starts_at: Date }>`
      select distinct e.starts_at
      from exams e
      where e.organization_id = ${student.organizationId}
        and e.starts_at is not null
        and e.status <> 'DRAFT'
        and (
          exists (select 1 from exam_registrations er
                  where er.exam_id = e.id and er.student_id = ${student.id})
          or exists (select 1 from exam_attempts a
                     where a.exam_id = e.id and a.student_id = ${student.id})
          or exists (select 1 from exam_level_eligibilities el
                     where el.target_exam_id = e.id and el.student_id = ${student.id})
        )
    `.execute(this.db);
    return rows.map((row) => row.starts_at);
  }

  /**
   * The exam for the calendar file, only when the student may see it: a non-draft exam of their
   * organization that they are registered for (not cancelled) or hold a live eligibility for.
   */
  async calendarExam(
    student: StudentKey,
    examId: string,
    now: Date,
  ): Promise<CalendarRow | undefined> {
    const { rows } = await sql<CalendarRow>`
      select e.id as exam_id, e.title, e.description, e.status, e.starts_at, e.ends_at,
             e.updated_at, e.config_version, l.name as level_name, l.sequence as level_sequence,
             ${SLOT_START} as slot_starts_at, ${SLOT_END} as slot_ends_at
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      left join exam_registrations er on er.exam_id = e.id and er.student_id = ${student.id}
      left join exam_slots s on s.id = er.slot_id
      where e.id = ${examId}
        and e.organization_id = ${student.organizationId}
        and e.status <> 'DRAFT'
        and (
          (er.id is not null and er.status <> 'CANCELLED')
          or exists (
            select 1 from exam_level_eligibilities el
            where el.student_id = ${student.id} and el.target_exam_id = e.id
              and (el.status = 'PENDING'
                or (el.status = 'ELIGIBLE' and (el.expires_at is null or el.expires_at > ${now})))
          )
        )
    `.execute(this.db);
    return rows[0];
  }
}

export interface StudentKey {
  readonly id: string;
  readonly organizationId: string;
}

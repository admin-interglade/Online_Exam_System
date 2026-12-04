import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { ReportingPeriod } from '../admin-dashboard/index.js';

import type { SchoolScope } from './school-admin-dashboard.rules.js';

/**
 * Read-only aggregates for the School Admin dashboard. EVERY query filters by the caller's
 * organization AND school (`scope`, taken from the session), except the ranking, which compares
 * schools but returns only the caller's school's row and organization-wide aggregates: other
 * schools' ids, names and student rows never leave the database.
 *
 * Plain SQL (`sql` template, every value a bound parameter) for the same reason as the Portal
 * Admin dashboard (ADR 0007): the tables belong to other modules or to modules not built yet.
 * The PostgreSQL integration test runs every query against the migrated schema.
 *
 * PostgreSQL returns `count(*)` as a string (bigint) and `numeric` as a string; the service
 * converts them.
 */
type Count = string;
type Numeric = string;

/** `timestamptz` for 00:00 of `day` in `timeZone`. */
function startOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`((${day}::date)::timestamp at time zone ${timeZone})`;
}

/** `timestamptz` for 00:00 of the day after `day` in `timeZone` (exclusive upper bound). */
function endOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`(((${day}::date) + 1)::timestamp at time zone ${timeZone})`;
}

/** `column = value` when the filter is set, otherwise `true`. */
function equals(column: string, value: string | number | undefined): RawBuilder<boolean> {
  return value === undefined ? sql<boolean>`true` : sql<boolean>`${sql.ref(column)} = ${value}`;
}

export interface StudentFilters {
  readonly grade?: number | undefined;
  readonly categoryId?: string | undefined;
}

export interface ExamFilters {
  readonly categoryId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly examId?: string | undefined;
}

export interface PeriodFilter {
  readonly range: ReportingPeriod;
  readonly timeZone: string;
}

/** Exams that started in the period and have started by `now`. */
function examStartedIn(alias: string, { range, timeZone }: PeriodFilter, now: Date) {
  const startsAt = sql.ref(`${alias}.starts_at`);
  return sql<boolean>`${startsAt} >= ${startOfDay(range.from, timeZone)}
    and ${startsAt} < ${endOfDay(range.to, timeZone)}
    and ${startsAt} <= ${now}`;
}

function examFilter(alias: string, filters: ExamFilters) {
  return sql<boolean>`${equals(`${alias}.category_id`, filters.categoryId)}
    and ${equals(`${alias}.exam_level_id`, filters.examLevelId)}
    and ${equals(`${alias}.id`, filters.examId)}`;
}

function studentFilter(alias: string, filters: StudentFilters) {
  return sql<boolean>`${equals(`${alias}.grade`, filters.grade)}
    and ${equals(`${alias}.category_id`, filters.categoryId)}`;
}

export interface ExamRow {
  id: string;
  code: string;
  title: string;
  status: string;
  starts_at: Date;
  ends_at: Date | null;
  exam_level_id: string;
  level_name: string;
  category_id: string;
  category_name: string;
  confirmed: Count;
  pending_payment: Count;
  eligible: Count;
  total_count: Count;
}

export interface PerformanceRow {
  exam_id: string;
  code: string;
  title: string;
  starts_at: Date;
  exam_level_id: string;
  level_name: string;
  level_sequence: number;
  category_name: string;
  registered: Count;
  attended: Count;
  results_published: Count;
  passed: Count;
}

export class SchoolAdminDashboardRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- overview -------------------------------------------------------------------------------

  async school(scope: SchoolScope) {
    const { rows } = await sql<{
      id: string;
      code: string | null;
      name: string;
      city: string | null;
    }>`
      select id, code, name, city
      from schools
      where id = ${scope.schoolId} and organization_id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async gradesInSchool(scope: SchoolScope) {
    const { rows } = await sql<{ grade: number }>`
      select distinct grade
      from student_profiles
      where organization_id = ${scope.organizationId} and school_id = ${scope.schoolId}
      order by grade
    `.execute(this.db);
    return rows.map((row) => row.grade);
  }

  async categories(scope: SchoolScope) {
    const { rows } = await sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active
      from student_categories
      where organization_id = ${scope.organizationId}
      order by priority, name, id
    `.execute(this.db);
    return rows;
  }

  async examLevels(scope: SchoolScope) {
    const { rows } = await sql<{ id: string; name: string; is_active: boolean; sequence: number }>`
      select id, name, is_active, sequence
      from exam_levels
      where organization_id = ${scope.organizationId}
      order by sequence, id
    `.execute(this.db);
    return rows;
  }

  /** Exams the school's students registered for, latest first. */
  async examOptions(scope: SchoolScope, limit: number) {
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      exam_level_id: string;
      category_id: string;
      starts_at: Date | null;
    }>`
      select e.id, e.code, e.title, e.exam_level_id, e.category_id, e.starts_at
      from exams e
      where e.organization_id = ${scope.organizationId}
        and e.status <> 'DRAFT'
        and exists (
          select 1 from exam_registrations r
          where r.exam_id = e.id and r.school_id = ${scope.schoolId}
        )
      order by e.starts_at desc nulls last, e.title, e.id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  // --- students -------------------------------------------------------------------------------

  async studentTotals(scope: SchoolScope, filters: StudentFilters) {
    const { rows } = await sql<{ total: Count; pending_category_review: Count }>`
      select
        count(*) as total,
        count(*) filter (where sp.category_status = 'PENDING_REVIEW') as pending_category_review
      from student_profiles sp
      where sp.organization_id = ${scope.organizationId}
        and sp.school_id = ${scope.schoolId}
        and ${studentFilter('sp', filters)}
    `.execute(this.db);
    return rows[0] ?? { total: '0', pending_category_review: '0' };
  }

  async studentsByAccountStatus(scope: SchoolScope, filters: StudentFilters) {
    const { rows } = await sql<{ status: string; count: Count }>`
      select u.status, count(*) as count
      from student_profiles sp
      join users u on u.id = sp.user_id
      where sp.organization_id = ${scope.organizationId}
        and sp.school_id = ${scope.schoolId}
        and ${studentFilter('sp', filters)}
      group by u.status
      order by u.status
    `.execute(this.db);
    return rows;
  }

  async studentsByGrade(scope: SchoolScope, filters: StudentFilters) {
    const { rows } = await sql<{ grade: number; count: Count }>`
      select sp.grade, count(*) as count
      from student_profiles sp
      where sp.organization_id = ${scope.organizationId}
        and sp.school_id = ${scope.schoolId}
        and ${studentFilter('sp', filters)}
      group by sp.grade
      order by sp.grade
    `.execute(this.db);
    return rows;
  }

  /** Every category of the organization, empty ones included, with the school's students. */
  async studentsByCategory(scope: SchoolScope, filters: StudentFilters) {
    const { rows } = await sql<{
      category_id: string;
      code: string;
      name: string;
      is_active: boolean;
      count: Count;
    }>`
      select c.id as category_id, c.code, c.name, c.is_active, count(sp.user_id) as count
      from student_categories c
      left join student_profiles sp
        on sp.category_id = c.id
        and sp.organization_id = c.organization_id
        and sp.school_id = ${scope.schoolId}
        and ${studentFilter('sp', filters)}
      where c.organization_id = ${scope.organizationId}
      group by c.id
      order by c.priority, c.name, c.id
    `.execute(this.db);
    return rows;
  }

  // --- payments -------------------------------------------------------------------------------

  /** The school's payments created in the range, per status and currency. */
  async paymentsByStatus(scope: SchoolScope, period: PeriodFilter, filters: StudentFilters) {
    const { range, timeZone } = period;
    const { rows } = await sql<{ status: string; currency: string; count: Count; amount: Numeric }>`
      select p.status, p.currency, count(*) as count, sum(p.amount)::text as amount
      from payments p
      join student_profiles sp on sp.user_id = p.student_id
      where p.organization_id = ${scope.organizationId}
        and p.school_id = ${scope.schoolId}
        and p.created_at >= ${startOfDay(range.from, timeZone)}
        and p.created_at < ${endOfDay(range.to, timeZone)}
        and ${studentFilter('sp', filters)}
      group by p.status, p.currency
      order by p.status, p.currency
    `.execute(this.db);
    return rows;
  }

  // --- exams ----------------------------------------------------------------------------------

  /**
   * Exams for the school with its registration and eligibility counts. `upcoming` = SCHEDULED or
   * PUBLISHED and not started, plus PUBLISHED exams whose window is open (live); listed when the
   * school has registrations or eligible students. `completed` = PUBLISHED, CLOSED or ARCHIVED
   * with the window ended, listed only when the school had registrations. `total_count` is the
   * number of matching exams before the limit.
   */
  async exams(
    scope: SchoolScope,
    now: Date,
    phase: 'upcoming' | 'completed',
    filters: ExamFilters,
    limit: number,
  ): Promise<ExamRow[]> {
    const condition =
      phase === 'upcoming'
        ? sql`e.status in ('SCHEDULED', 'PUBLISHED') and e.starts_at is not null
            and (e.starts_at > ${now}
              or (e.status = 'PUBLISHED' and e.ends_at > ${now}))
            and (reg.confirmed + reg.pending_payment > 0 or elig.eligible > 0)`
        : sql`e.status in ('PUBLISHED', 'CLOSED', 'ARCHIVED') and e.starts_at is not null
            and e.ends_at <= ${now}
            and reg.confirmed + reg.pending_payment > 0`;
    const order =
      phase === 'upcoming' ? sql`e.starts_at, e.title, e.id` : sql`e.ends_at desc, e.title, e.id`;
    const { rows } = await sql<ExamRow>`
      select
        e.id, e.code, e.title, e.status, e.starts_at, e.ends_at,
        l.id as exam_level_id, l.name as level_name,
        c.id as category_id, c.name as category_name,
        reg.confirmed, reg.pending_payment, elig.eligible,
        count(*) over () as total_count
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      join student_categories c on c.id = e.category_id
      cross join lateral (
        select
          count(*) filter (where r.status = 'CONFIRMED') as confirmed,
          count(*) filter (where r.status = 'PENDING_PAYMENT') as pending_payment
        from exam_registrations r
        where r.exam_id = e.id and r.school_id = ${scope.schoolId}
      ) reg
      cross join lateral (
        select count(*) as eligible
        from student_profiles sp
        join users u on u.id = sp.user_id
        where sp.organization_id = e.organization_id
          and sp.school_id = ${scope.schoolId}
          and sp.category_id = e.category_id
          and u.status = 'ACTIVE'
      ) elig
      where e.organization_id = ${scope.organizationId}
        and ${examFilter('e', filters)}
        and ${condition}
      order by ${order}
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  // --- attendance and pass rates --------------------------------------------------------------

  /**
   * Per exam that started in the period: the school's CONFIRMED registrations, how many of those
   * students started an attempt, how many have a PUBLISHED result and how many passed. The
   * cohort is the registration (copied school at registration time), so every rate is ≤ 100 %.
   */
  async performanceByExam(
    scope: SchoolScope,
    period: PeriodFilter,
    now: Date,
    filters: ExamFilters & StudentFilters,
  ): Promise<PerformanceRow[]> {
    const { rows } = await sql<PerformanceRow>`
      select
        e.id as exam_id, e.code, e.title, e.starts_at,
        l.id as exam_level_id, l.name as level_name, l.sequence as level_sequence,
        c.name as category_name,
        count(*) as registered,
        count(*) filter (
          where exists (select 1 from exam_attempts a where a.registration_id = r.id)
        ) as attended,
        count(*) filter (
          where exists (
            select 1 from results x
            where x.exam_id = r.exam_id and x.student_id = r.student_id and x.status = 'PUBLISHED'
          )
        ) as results_published,
        count(*) filter (
          where exists (
            select 1 from results x
            where x.exam_id = r.exam_id and x.student_id = r.student_id
              and x.status = 'PUBLISHED' and x.outcome = 'PASS'
          )
        ) as passed
      from exam_registrations r
      join exams e on e.id = r.exam_id
      join exam_levels l on l.id = e.exam_level_id
      join student_categories c on c.id = e.category_id
      join student_profiles sp on sp.user_id = r.student_id
      where r.organization_id = ${scope.organizationId}
        and r.school_id = ${scope.schoolId}
        and r.status = 'CONFIRMED'
        and ${examStartedIn('e', period, now)}
        and ${examFilter('e', filters)}
        and ${equals('sp.grade', filters.grade)}
      group by e.id, l.id, c.id
      order by e.starts_at desc, e.title, e.id
    `.execute(this.db);
    return rows;
  }

  // --- top performers -------------------------------------------------------------------------

  /**
   * Each student's best PUBLISHED result at this school (highest percentage, then marks, then
   * earliest publication) among exams that started in the period, ranked by percentage.
   * `school_rank` and `total_count` are computed before the limit.
   */
  async topPerformers(
    scope: SchoolScope,
    period: PeriodFilter,
    now: Date,
    filters: ExamFilters & StudentFilters,
    limit: number,
  ) {
    const { rows } = await sql<{
      student_id: string;
      full_name: string;
      grade: number;
      category_name: string | null;
      exam_id: string;
      exam_title: string;
      level_name: string;
      percentage: Numeric;
      marks_obtained: Numeric;
      total_marks: Numeric;
      outcome: string;
      exam_rank: number | null;
      school_rank: Count;
      total_count: Count;
    }>`
      with best as (
        select distinct on (x.student_id)
          x.student_id, x.exam_id, x.percentage, x.marks_obtained, x.total_marks, x.outcome,
          x.rank as exam_rank
        from results x
        join exams e on e.id = x.exam_id
        join student_profiles sp on sp.user_id = x.student_id
        where x.organization_id = ${scope.organizationId}
          and x.school_id = ${scope.schoolId}
          and x.status = 'PUBLISHED'
          and ${examStartedIn('e', period, now)}
          and ${examFilter('e', filters)}
          and ${equals('sp.grade', filters.grade)}
        order by x.student_id, x.percentage desc, x.marks_obtained desc, x.published_at, x.id
      )
      select
        b.student_id, sp.full_name, sp.grade, c.name as category_name,
        b.exam_id, e.title as exam_title, l.name as level_name,
        b.percentage::text as percentage, b.marks_obtained::text as marks_obtained,
        b.total_marks::text as total_marks, b.outcome, b.exam_rank,
        rank() over (order by b.percentage desc) as school_rank,
        count(*) over () as total_count
      from best b
      join student_profiles sp on sp.user_id = b.student_id
      left join student_categories c on c.id = sp.category_id
      join exams e on e.id = b.exam_id
      join exam_levels l on l.id = e.exam_level_id
      order by b.percentage desc, b.marks_obtained desc, sp.full_name, b.student_id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  // --- school ranking -------------------------------------------------------------------------

  /**
   * Ranks the organization's ACTIVE schools by the mean of their students' best PUBLISHED
   * percentage per exam (exams started in the period). Schools with fewer than `minResults`
   * counted results are not ranked. Returns ONE row: the caller's school's figures and
   * organization-wide aggregates. No other school's identity or figures are selected out.
   */
  async ranking(
    scope: SchoolScope,
    period: PeriodFilter,
    now: Date,
    filters: ExamFilters,
    minResults: number,
  ) {
    const { rows } = await sql<{
      ranked_schools: Count;
      participating_schools: Count;
      organization_average: Numeric | null;
      own_average: Numeric | null;
      own_results: Count | null;
      own_passed: Count | null;
      own_rank: Count | null;
    }>`
      with best as (
        select x.school_id, x.student_id, x.exam_id,
          max(x.percentage) as percentage,
          bool_or(x.outcome = 'PASS') as passed
        from results x
        join exams e on e.id = x.exam_id
        join schools s on s.id = x.school_id and s.is_active
        where x.organization_id = ${scope.organizationId}
          and x.status = 'PUBLISHED'
          and ${examStartedIn('e', period, now)}
          and ${examFilter('e', filters)}
        group by x.school_id, x.student_id, x.exam_id
      ),
      per_school as (
        select school_id, avg(percentage) as average, count(*) as results,
          count(*) filter (where passed) as passed
        from best
        group by school_id
      ),
      ranked as (
        select school_id, rank() over (order by average desc) as position
        from per_school
        where results >= ${minResults}
      )
      select
        (select count(*) from ranked) as ranked_schools,
        (select count(*) from per_school) as participating_schools,
        (select round(avg(percentage), 2)::text from best) as organization_average,
        round(own.average, 2)::text as own_average,
        own.results as own_results,
        own.passed as own_passed,
        (select position from ranked where school_id = ${scope.schoolId}) as own_rank
      from (select 1) as one
      left join per_school own on own.school_id = ${scope.schoolId}
    `.execute(this.db);
    return rows[0];
  }
}

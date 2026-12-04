import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { ReportingPeriod } from '../admin-dashboard/index.js';

import type { OrganizationScope, TrendGranularity } from './organization-dashboard.rules.js';

/**
 * Read-only aggregates for the Organization Admin dashboard (ADR 0015). EVERY query filters by
 * the caller's organization (`scope`, from the session); a school filter narrows further and has
 * already been checked to belong to the organization. Only counts, rates, school names and exam
 * titles leave the database: no student names, contacts or ids.
 *
 * Plain SQL through Kysely's `sql` template (every value a bound parameter), like the Portal and
 * School Admin dashboards (ADRs 0007, 0012): the tables belong to other modules. PostgreSQL
 * returns `count(*)` and `numeric` as strings; the service converts them.
 */
type Count = string;
type Numeric = string;

export interface Filters {
  readonly schoolId?: string | undefined;
  readonly categoryId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly examId?: string | undefined;
}

export interface PeriodFilter {
  readonly range: ReportingPeriod;
  readonly timeZone: string;
}

function startOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`((${day}::date)::timestamp at time zone ${timeZone})`;
}

function endOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`(((${day}::date) + 1)::timestamp at time zone ${timeZone})`;
}

function inPeriod(column: string, { range, timeZone }: PeriodFilter): RawBuilder<boolean> {
  const ref = sql.ref(column);
  return sql<boolean>`${ref} >= ${startOfDay(range.from, timeZone)}
    and ${ref} < ${endOfDay(range.to, timeZone)}`;
}

function equals(column: string, value: string | number | undefined): RawBuilder<boolean> {
  return value === undefined ? sql<boolean>`true` : sql<boolean>`${sql.ref(column)} = ${value}`;
}

/** Exams that started in the period and have started by `now` (as the School Admin dashboard). */
function examStartedIn(alias: string, period: PeriodFilter, now: Date) {
  return sql<boolean>`${inPeriod(`${alias}.starts_at`, period)}
    and ${sql.ref(`${alias}.starts_at`)} <= ${now}`;
}

/** Exam level, exam and (for exam widgets) the exam's category. */
function examFilter(alias: string, filters: Filters, withCategory: boolean) {
  return sql<boolean>`${equals(`${alias}.exam_level_id`, filters.examLevelId)}
    and ${equals(`${alias}.id`, filters.examId)}
    and ${withCategory ? equals(`${alias}.category_id`, filters.categoryId) : sql`true`}`;
}

export interface ParticipationRow {
  exam_id: string;
  code: string;
  title: string;
  starts_at: Date;
  exam_level_id: string;
  level_name: string;
  level_sequence: number;
  category_name: string;
  school_id: string | null;
  school_code: string | null;
  school_name: string | null;
  registered: Count;
  appeared: Count;
  results_published: Count;
  passed: Count;
}

export interface ProctoringTotalsRow {
  info: Count;
  warning: Count;
  critical: Count;
  attempts_with_incidents: Count;
}

export class OrganizationDashboardRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- overview and filter checks ------------------------------------------------------------

  async organization(scope: OrganizationScope) {
    const { rows } = await sql<{ id: string; code: string; name: string }>`
      select id, code, name from organizations where id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async schools(scope: OrganizationScope) {
    const { rows } = await sql<{
      id: string;
      code: string | null;
      name: string;
      is_active: boolean;
    }>`
      select id, code, name, is_active
      from schools
      where organization_id = ${scope.organizationId}
      order by name, id
    `.execute(this.db);
    return rows;
  }

  async school(scope: OrganizationScope, schoolId: string) {
    const { rows } = await sql<{
      id: string;
      code: string | null;
      name: string;
      city: string | null;
      is_active: boolean;
    }>`
      select id, code, name, city, is_active
      from schools
      where id = ${schoolId} and organization_id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async categories(scope: OrganizationScope) {
    const { rows } = await sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active
      from student_categories
      where organization_id = ${scope.organizationId}
      order by priority, name, id
    `.execute(this.db);
    return rows;
  }

  async examLevels(scope: OrganizationScope) {
    const { rows } = await sql<{ id: string; name: string; sequence: number; is_active: boolean }>`
      select id, name, sequence, is_active
      from exam_levels
      where organization_id = ${scope.organizationId}
      order by sequence, id
    `.execute(this.db);
    return rows;
  }

  async exams(scope: OrganizationScope, limit: number) {
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      exam_level_id: string;
      category_id: string;
      starts_at: Date | null;
    }>`
      select id, code, title, exam_level_id, category_id, starts_at
      from exams
      where organization_id = ${scope.organizationId} and status <> 'DRAFT'
      order by starts_at desc nulls last, title, id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  /** Which of the filter ids belong to the organization (and the exam's level and category). */
  async filterRecords(scope: OrganizationScope, filters: Filters) {
    const none = '00000000-0000-0000-0000-000000000000';
    const { rows } = await sql<{
      school: boolean;
      category: boolean;
      level: boolean;
      exam_level_id: string | null;
      exam_category_id: string | null;
    }>`
      select
        exists (select 1 from schools where id = ${filters.schoolId ?? none}
          and organization_id = ${scope.organizationId}) as school,
        exists (select 1 from student_categories where id = ${filters.categoryId ?? none}
          and organization_id = ${scope.organizationId}) as category,
        exists (select 1 from exam_levels where id = ${filters.examLevelId ?? none}
          and organization_id = ${scope.organizationId}) as level,
        (select exam_level_id from exams where id = ${filters.examId ?? none}
          and organization_id = ${scope.organizationId}) as exam_level_id,
        (select category_id from exams where id = ${filters.examId ?? none}
          and organization_id = ${scope.organizationId}) as exam_category_id
    `.execute(this.db);
    return rows[0];
  }

  // --- schools and students ------------------------------------------------------------------

  async schoolCounts(scope: OrganizationScope, filters: Filters) {
    const { rows } = await sql<{ total: Count; active: Count }>`
      select count(*) as total, count(*) filter (where is_active) as active
      from schools
      where organization_id = ${scope.organizationId} and ${equals('id', filters.schoolId)}
    `.execute(this.db);
    return rows[0] ?? { total: '0', active: '0' };
  }

  async studentsByStatus(scope: OrganizationScope, filters: Filters) {
    const { rows } = await sql<{ status: string; count: Count; unlisted: Count }>`
      select u.status, count(*) as count,
        count(*) filter (where sp.school_id is null) as unlisted
      from student_profiles sp
      join users u on u.id = sp.user_id
      where sp.organization_id = ${scope.organizationId}
        and ${equals('sp.school_id', filters.schoolId)}
        and ${equals('sp.category_id', filters.categoryId)}
      group by u.status
      order by u.status
    `.execute(this.db);
    return rows;
  }

  /** Every school of the organization (empty ones too) with its students by account status. */
  async studentsBySchool(scope: OrganizationScope, filters: Filters) {
    const { rows } = await sql<{
      school_id: string;
      code: string | null;
      name: string;
      is_active: boolean;
      total: Count;
      active: Count;
      pending_payment: Count;
    }>`
      select s.id as school_id, s.code, s.name, s.is_active,
        count(u.id) as total,
        count(u.id) filter (where u.status = 'ACTIVE') as active,
        count(u.id) filter (where u.status = 'PENDING_PAYMENT') as pending_payment
      from schools s
      left join student_profiles sp
        on sp.school_id = s.id and sp.organization_id = s.organization_id
        and ${equals('sp.category_id', filters.categoryId)}
      left join users u on u.id = sp.user_id
      where s.organization_id = ${scope.organizationId}
        and ${equals('s.id', filters.schoolId)}
      group by s.id
      order by count(u.id) desc, s.name, s.id
    `.execute(this.db);
    return rows;
  }

  // --- registration funnel -------------------------------------------------------------------

  /**
   * The cohort of students whose account was created in the period (school and student category
   * filters apply), with nested stages: paid (a registration fee with `paid_at`), appeared (paid
   * and at least one exam attempt) and qualified (appeared and a PUBLISHED PASS result). The
   * exam and exam level filters narrow the attempt and result conditions.
   */
  private cohort(scope: OrganizationScope, period: PeriodFilter, filters: Filters) {
    return sql`
      select
        sp.created_at,
        exists (
          select 1 from payments p
          where p.student_id = sp.user_id and p.purpose = 'REGISTRATION_FEE'
            and p.paid_at is not null
        ) as paid,
        exists (
          select 1 from exam_attempts a join exams e on e.id = a.exam_id
          where a.student_id = sp.user_id and ${examFilter('e', filters, false)}
        ) as attempted,
        exists (
          select 1 from results x join exams e on e.id = x.exam_id
          where x.student_id = sp.user_id and x.status = 'PUBLISHED' and x.outcome = 'PASS'
            and ${examFilter('e', filters, false)}
        ) as passed
      from student_profiles sp
      where sp.organization_id = ${scope.organizationId}
        and ${inPeriod('sp.created_at', period)}
        and ${equals('sp.school_id', filters.schoolId)}
        and ${equals('sp.category_id', filters.categoryId)}
    `;
  }

  async funnel(scope: OrganizationScope, period: PeriodFilter, filters: Filters) {
    const { rows } = await sql<{
      registered: Count;
      paid: Count;
      appeared: Count;
      qualified: Count;
    }>`
      select
        count(*) as registered,
        count(*) filter (where c.paid) as paid,
        count(*) filter (where c.paid and c.attempted) as appeared,
        count(*) filter (where c.paid and c.attempted and c.passed) as qualified
      from (${this.cohort(scope, period, filters)}) c
    `.execute(this.db);
    return rows[0] ?? { registered: '0', paid: '0', appeared: '0', qualified: '0' };
  }

  async funnelTrend(
    scope: OrganizationScope,
    period: PeriodFilter,
    filters: Filters,
    granularity: TrendGranularity,
  ) {
    const unit = granularity === 'DAY' ? 'day' : 'week';
    const { rows } = await sql<{ period_start: string; registered: Count; paid: Count }>`
      select
        to_char(date_trunc(${unit}, c.created_at at time zone ${period.timeZone}), 'YYYY-MM-DD')
          as period_start,
        count(*) as registered,
        count(*) filter (where c.paid) as paid
      from (${this.cohort(scope, period, filters)}) c
      group by 1
      order by 1
    `.execute(this.db);
    return rows;
  }

  // --- participation and pass rates ----------------------------------------------------------

  /**
   * Per exam (started in the period) and school: CONFIRMED registrations, how many of those
   * students started an attempt, have a PUBLISHED result, and passed. The school is the one
   * copied onto the registration, so a student who changes school stays counted where they
   * registered. Every count is of registrations, so nobody is counted twice per exam.
   */
  async participation(
    scope: OrganizationScope,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
  ): Promise<ParticipationRow[]> {
    const { rows } = await sql<ParticipationRow>`
      select
        e.id as exam_id, e.code, e.title, e.starts_at,
        l.id as exam_level_id, l.name as level_name, l.sequence as level_sequence,
        c.name as category_name,
        s.id as school_id, s.code as school_code, s.name as school_name,
        count(*) as registered,
        count(*) filter (
          where exists (select 1 from exam_attempts a where a.registration_id = r.id)
        ) as appeared,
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
      left join schools s on s.id = r.school_id
      where r.organization_id = ${scope.organizationId}
        and r.status = 'CONFIRMED'
        and ${examStartedIn('e', period, now)}
        and ${examFilter('e', filters, true)}
        and ${equals('r.school_id', filters.schoolId)}
      group by e.id, l.id, c.id, s.id
      order by e.starts_at desc, e.title, e.id, s.name
    `.execute(this.db);
    return rows;
  }

  // --- top schools ---------------------------------------------------------------------------

  /**
   * Every ACTIVE school that took part (CONFIRMED registrations or published results for exams
   * started in the period), with participation and performance figures and its competition rank
   * by `metric` (null when below the minimum). Performance: the mean of each student's best
   * PUBLISHED percentage per exam. Participation: appeared ÷ CONFIRMED registrations.
   */
  async schoolRanking(
    scope: OrganizationScope,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
    options: { metric: 'performance' | 'participation'; minResults: number; minRegistered: number },
  ) {
    const metricColumn =
      options.metric === 'performance' ? sql`m.average` : sql`m.participation_rate`;
    const eligible =
      options.metric === 'performance'
        ? sql`m.results >= ${options.minResults}`
        : sql`m.registered >= ${options.minRegistered}`;
    const { rows } = await sql<{
      school_id: string;
      code: string | null;
      name: string;
      total_students: Count;
      registered: Count;
      appeared: Count;
      results: Count;
      passed: Count;
      average: Numeric | null;
      position: Count | null;
      ranked_schools: Count;
      participating_schools: Count;
      organization_average: Numeric | null;
    }>`
      with regs as (
        select r.school_id,
          count(*) as registered,
          count(*) filter (
            where exists (select 1 from exam_attempts a where a.registration_id = r.id)
          ) as appeared
        from exam_registrations r
        join exams e on e.id = r.exam_id
        where r.organization_id = ${scope.organizationId}
          and r.status = 'CONFIRMED'
          and ${examStartedIn('e', period, now)}
          and ${examFilter('e', filters, true)}
        group by r.school_id
      ),
      best as (
        select x.school_id, x.student_id, x.exam_id,
          max(x.percentage) as percentage,
          bool_or(x.outcome = 'PASS') as passed
        from results x
        join exams e on e.id = x.exam_id
        where x.organization_id = ${scope.organizationId}
          and x.status = 'PUBLISHED'
          and ${examStartedIn('e', period, now)}
          and ${examFilter('e', filters, true)}
        group by x.school_id, x.student_id, x.exam_id
      ),
      perf as (
        select school_id, avg(percentage) as average, count(*) as results,
          count(*) filter (where passed) as passed
        from best
        group by school_id
      ),
      m as (
        select s.id as school_id, s.code, s.name,
          (select count(*) from student_profiles sp where sp.school_id = s.id) as total_students,
          coalesce(regs.registered, 0) as registered,
          coalesce(regs.appeared, 0) as appeared,
          case when coalesce(regs.registered, 0) > 0
            then regs.appeared::numeric / regs.registered end as participation_rate,
          coalesce(perf.results, 0) as results,
          coalesce(perf.passed, 0) as passed,
          perf.average
        from schools s
        left join regs on regs.school_id = s.id
        left join perf on perf.school_id = s.id
        where s.organization_id = ${scope.organizationId} and s.is_active
          and (regs.school_id is not null or perf.school_id is not null)
      ),
      ranked as (
        select m.*,
          case when ${eligible}
            then rank() over (partition by ${eligible} order by ${metricColumn} desc) end
            as position
        from m
      )
      select
        school_id, code, name, total_students, registered, appeared, results, passed,
        round(average, 2)::text as average, position,
        count(*) filter (where position is not null) over () as ranked_schools,
        count(*) over () as participating_schools,
        (select round(avg(percentage), 2)::text from best
          join schools s on s.id = best.school_id and s.is_active) as organization_average
      from ranked
      order by position nulls last,
        ${options.metric === 'performance' ? sql`results desc` : sql`registered desc`},
        name, school_id
    `.execute(this.db);
    return rows;
  }

  /** The school's mean best published percentage per student and exam (drill-down). */
  async schoolAverage(
    scope: OrganizationScope,
    schoolId: string,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
  ) {
    const { rows } = await sql<{ average: Numeric | null }>`
      select round(avg(b.percentage), 2)::text as average
      from (
        select max(x.percentage) as percentage
        from results x
        join exams e on e.id = x.exam_id
        where x.organization_id = ${scope.organizationId}
          and x.school_id = ${schoolId}
          and x.status = 'PUBLISHED'
          and ${examStartedIn('e', period, now)}
          and ${examFilter('e', filters, true)}
        group by x.student_id, x.exam_id
      ) b
    `.execute(this.db);
    return rows[0]?.average ?? null;
  }

  // --- proctoring ----------------------------------------------------------------------------

  /** Events in the period by severity; the school is the attempt's. */
  async proctoringTotals(
    scope: OrganizationScope,
    period: PeriodFilter,
    filters: Filters,
  ): Promise<ProctoringTotalsRow> {
    const { rows } = await sql<ProctoringTotalsRow>`
      select
        count(*) filter (where ev.severity = 'INFO') as info,
        count(*) filter (where ev.severity = 'WARNING') as warning,
        count(*) filter (where ev.severity = 'CRITICAL') as critical,
        count(distinct ev.attempt_id) filter (where ev.severity in ('WARNING', 'CRITICAL'))
          as attempts_with_incidents
      from proctoring_events ev
      join exam_attempts a on a.id = ev.attempt_id
      join exams e on e.id = a.exam_id
      where ev.organization_id = ${scope.organizationId}
        and ${inPeriod('ev.occurred_at', period)}
        and ${equals('a.school_id', filters.schoolId)}
        and ${examFilter('e', filters, true)}
    `.execute(this.db);
    return rows[0] ?? { info: '0', warning: '0', critical: '0', attempts_with_incidents: '0' };
  }

  async incidentsByType(scope: OrganizationScope, period: PeriodFilter, filters: Filters) {
    const { rows } = await sql<{ event_type: string; incidents: Count }>`
      select ev.event_type, count(*) as incidents
      from proctoring_events ev
      join exam_attempts a on a.id = ev.attempt_id
      join exams e on e.id = a.exam_id
      where ev.organization_id = ${scope.organizationId}
        and ev.severity in ('WARNING', 'CRITICAL')
        and ${inPeriod('ev.occurred_at', period)}
        and ${equals('a.school_id', filters.schoolId)}
        and ${examFilter('e', filters, true)}
      group by ev.event_type
      order by count(*) desc, ev.event_type
    `.execute(this.db);
    return rows;
  }

  /** Flagged snapshots (non-empty `flags`) captured in the period, by review status. */
  async reviewsByStatus(scope: OrganizationScope, period: PeriodFilter, filters: Filters) {
    const { rows } = await sql<{ review_status: string; count: Count }>`
      select ps.review_status, count(*) as count
      from proctoring_snapshots ps
      join exam_attempts a on a.id = ps.attempt_id
      join exams e on e.id = a.exam_id
      where ps.organization_id = ${scope.organizationId}
        and cardinality(ps.flags) > 0
        and ${inPeriod('ps.captured_at', period)}
        and ${equals('a.school_id', filters.schoolId)}
        and ${examFilter('e', filters, true)}
      group by ps.review_status
    `.execute(this.db);
    return rows;
  }

  async proctoringBySchool(scope: OrganizationScope, period: PeriodFilter, filters: Filters) {
    const { rows } = await sql<{
      school_id: string;
      code: string | null;
      name: string;
      incidents: Count;
      critical: Count;
      attempts_with_incidents: Count;
      pending_reviews: Count;
    }>`
      with ev as (
        select a.school_id, ev.attempt_id, ev.severity
        from proctoring_events ev
        join exam_attempts a on a.id = ev.attempt_id
        join exams e on e.id = a.exam_id
        where ev.organization_id = ${scope.organizationId}
          and ev.severity in ('WARNING', 'CRITICAL')
          and ${inPeriod('ev.occurred_at', period)}
          and ${equals('a.school_id', filters.schoolId)}
          and ${examFilter('e', filters, true)}
      ),
      rv as (
        select a.school_id, count(*) as pending
        from proctoring_snapshots ps
        join exam_attempts a on a.id = ps.attempt_id
        join exams e on e.id = a.exam_id
        where ps.organization_id = ${scope.organizationId}
          and cardinality(ps.flags) > 0 and ps.review_status = 'PENDING'
          and ${inPeriod('ps.captured_at', period)}
          and ${equals('a.school_id', filters.schoolId)}
          and ${examFilter('e', filters, true)}
        group by a.school_id
      ),
      per_school as (
        select school_id, count(*) as incidents,
          count(*) filter (where severity = 'CRITICAL') as critical,
          count(distinct attempt_id) as attempts_with_incidents
        from ev
        group by school_id
      )
      select s.id as school_id, s.code, s.name,
        coalesce(p.incidents, 0) as incidents,
        coalesce(p.critical, 0) as critical,
        coalesce(p.attempts_with_incidents, 0) as attempts_with_incidents,
        coalesce(rv.pending, 0) as pending_reviews
      from schools s
      left join per_school p on p.school_id = s.id
      left join rv on rv.school_id = s.id
      where s.organization_id = ${scope.organizationId}
        and (p.school_id is not null or rv.school_id is not null)
      order by coalesce(p.incidents, 0) desc, coalesce(rv.pending, 0) desc, s.name, s.id
    `.execute(this.db);
    return rows;
  }

  // --- payments (drill-down) -----------------------------------------------------------------

  async paymentsByStatus(
    scope: OrganizationScope,
    schoolId: string,
    period: PeriodFilter,
    filters: Filters,
  ) {
    const { rows } = await sql<{ status: string; currency: string; count: Count; amount: Numeric }>`
      select p.status, p.currency, count(*) as count, sum(p.amount)::text as amount
      from payments p
      join student_profiles sp on sp.user_id = p.student_id
      where p.organization_id = ${scope.organizationId}
        and p.school_id = ${schoolId}
        and ${inPeriod('p.created_at', period)}
        and ${equals('sp.category_id', filters.categoryId)}
      group by p.status, p.currency
      order by p.status, p.currency
    `.execute(this.db);
    return rows;
  }
}

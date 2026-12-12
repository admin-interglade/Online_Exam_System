import { type RawBuilder, sql } from 'kysely';

import type { TenantRef } from '../../common/security/tenant.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { ReportingPeriod } from './reporting-period.js';

/**
 * Read-only aggregates for the Portal Admin dashboard. Every query is scoped to the caller's
 * organization and returns counts, never student-level rows.
 *
 * The queries are plain SQL (`sql` template, every value a bound parameter) because the dashboard
 * reads tables owned by other modules or by modules that do not exist yet (registrations,
 * attempts, payments, proctoring). Importing their Kysely table types would break module
 * isolation (src/modules/README.md), and declaring them here would claim ownership. See ADR 0007.
 *
 * PostgreSQL returns `count(*)` as a string (bigint); the service converts with `Number`.
 */
type Count = string;

/** `timestamptz` for 00:00 of `day` in `timeZone`. */
function startOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`((${day}::date)::timestamp at time zone ${timeZone})`;
}

/** `timestamptz` for 00:00 of the day after `day` in `timeZone` (exclusive upper bound). */
function endOfDay(day: string, timeZone: string): RawBuilder<Date> {
  return sql<Date>`(((${day}::date) + 1)::timestamp at time zone ${timeZone})`;
}

export interface PeriodBounds {
  readonly today: ReportingPeriod;
  readonly currentWeek: ReportingPeriod;
  readonly range: ReportingPeriod;
  readonly timeZone: string;
}

export interface CountsInPeriods {
  readonly today: Count;
  readonly current_week: Count;
  readonly in_range: Count;
}

export class AdminDashboardRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- schools and students -------------------------------------------------------------------

  async schoolTotals(tenant: TenantRef) {
    const { rows } = await sql<{ total: Count; active: Count }>`
      select count(*) as total, count(*) filter (where is_active) as active
      from schools
      where organization_id = ${tenant.organizationId}
    `.execute(this.db);
    return rows[0] ?? { total: '0', active: '0' };
  }

  async studentTotals(tenant: TenantRef) {
    const { rows } = await sql<{
      total: Count;
      pending_category_review: Count;
      at_unlisted_school: Count;
    }>`
      select
        count(*) as total,
        count(*) filter (where category_status = 'PENDING_REVIEW') as pending_category_review,
        count(*) filter (where school_id is null) as at_unlisted_school
      from student_profiles
      where organization_id = ${tenant.organizationId}
    `.execute(this.db);
    return rows[0] ?? { total: '0', pending_category_review: '0', at_unlisted_school: '0' };
  }

  /** Students per account status (`users.status`). Each student has exactly one user row. */
  async studentsByAccountStatus(tenant: TenantRef) {
    const { rows } = await sql<{ status: string; count: Count }>`
      select u.status, count(*) as count
      from student_profiles sp
      join users u on u.id = sp.user_id
      where sp.organization_id = ${tenant.organizationId}
      group by u.status
      order by u.status
    `.execute(this.db);
    return rows;
  }

  /** Every category of the organization (including empty ones), in priority order. */
  async studentsByCategory(tenant: TenantRef) {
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
        on sp.category_id = c.id and sp.organization_id = c.organization_id
      where c.organization_id = ${tenant.organizationId}
      group by c.id
      order by c.priority, c.name, c.id
    `.execute(this.db);
    return rows;
  }

  /** The `limit` registered schools with the most students (ties by name). */
  async studentsBySchool(tenant: TenantRef, limit: number) {
    const { rows } = await sql<{
      school_id: string;
      name: string;
      city: string | null;
      is_active: boolean;
      count: Count;
    }>`
      select s.id as school_id, s.name, s.city, s.is_active, count(sp.user_id) as count
      from schools s
      left join student_profiles sp
        on sp.school_id = s.id and sp.organization_id = s.organization_id
      where s.organization_id = ${tenant.organizationId}
      group by s.id
      order by count(sp.user_id) desc, s.name, s.id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  // --- registrations --------------------------------------------------------------------------

  /** New student accounts (`student_profiles.created_at`) today, this week and in the range. */
  async studentRegistrationCounts(tenant: TenantRef, bounds: PeriodBounds) {
    return this.countInPeriods('student_profiles', tenant, bounds);
  }

  /** Exam enrolments (`exam_registrations.created_at`) today, this week and in the range. */
  async examRegistrationCounts(tenant: TenantRef, bounds: PeriodBounds) {
    return this.countInPeriods('exam_registrations', tenant, bounds);
  }

  private async countInPeriods(
    table: 'student_profiles' | 'exam_registrations',
    tenant: TenantRef,
    bounds: PeriodBounds,
  ): Promise<CountsInPeriods> {
    const { timeZone: tz, today, currentWeek, range } = bounds;
    const lower = range.from < currentWeek.from ? range.from : currentWeek.from;
    const upper = range.to > today.to ? range.to : today.to;
    const { rows } = await sql<CountsInPeriods>`
      select
        count(*) filter (
          where created_at >= ${startOfDay(today.from, tz)} and created_at < ${endOfDay(today.to, tz)}
        ) as today,
        count(*) filter (
          where created_at >= ${startOfDay(currentWeek.from, tz)}
            and created_at < ${endOfDay(currentWeek.to, tz)}
        ) as current_week,
        count(*) filter (
          where created_at >= ${startOfDay(range.from, tz)} and created_at < ${endOfDay(range.to, tz)}
        ) as in_range
      from ${sql.table(table)}
      where organization_id = ${tenant.organizationId}
        and created_at >= ${startOfDay(lower, tz)}
        and created_at < ${endOfDay(upper, tz)}
    `.execute(this.db);
    return rows[0] ?? { today: '0', current_week: '0', in_range: '0' };
  }

  /** New student accounts and exam enrolments per local day of the range (days with none omitted). */
  async registrationsPerDay(tenant: TenantRef, range: ReportingPeriod, timeZone: string) {
    const from = startOfDay(range.from, timeZone);
    const to = endOfDay(range.to, timeZone);
    const { rows } = await sql<{ day: string; students: Count; exams: Count }>`
      with days as (
        select to_char(created_at at time zone ${timeZone}, 'YYYY-MM-DD') as day, 1 as students, 0 as exams
        from student_profiles
        where organization_id = ${tenant.organizationId} and created_at >= ${from} and created_at < ${to}
        union all
        select to_char(created_at at time zone ${timeZone}, 'YYYY-MM-DD'), 0, 1
        from exam_registrations
        where organization_id = ${tenant.organizationId} and created_at >= ${from} and created_at < ${to}
      )
      select day, sum(students)::bigint as students, sum(exams)::bigint as exams
      from days
      group by day
      order by day
    `.execute(this.db);
    return rows;
  }

  /** Exam enrolments created in the range, per enrolment status. */
  async examRegistrationsByStatus(tenant: TenantRef, range: ReportingPeriod, timeZone: string) {
    const { rows } = await sql<{ status: string; count: Count }>`
      select status, count(*) as count
      from exam_registrations
      where organization_id = ${tenant.organizationId}
        and created_at >= ${startOfDay(range.from, timeZone)}
        and created_at < ${endOfDay(range.to, timeZone)}
      group by status
    `.execute(this.db);
    return rows;
  }

  // --- payments -------------------------------------------------------------------------------

  /** Payments created in the range, per status, with amounts per currency. */
  async paymentsByStatus(tenant: TenantRef, range: ReportingPeriod, timeZone: string) {
    const { rows } = await sql<{ status: string; currency: string; count: Count; amount: string }>`
      select status, currency, count(*) as count, sum(amount)::text as amount
      from payments
      where organization_id = ${tenant.organizationId}
        and created_at >= ${startOfDay(range.from, timeZone)}
        and created_at < ${endOfDay(range.to, timeZone)}
      group by status, currency
      order by status, currency
    `.execute(this.db);
    return rows;
  }

  // --- exams and attempts ---------------------------------------------------------------------

  /**
   * Live exams (PUBLISHED, window open now) and upcoming ones (SCHEDULED or PUBLISHED, starting
   * later), soonest first, each with its enrolment and attempt counts. Each attempt row is
   * counted once, under its current status.
   */
  async examsWithAttempts(tenant: TenantRef, now: Date, phase: 'live' | 'upcoming', limit: number) {
    const condition =
      phase === 'live'
        ? sql`e.status = 'PUBLISHED' and e.starts_at <= ${now} and e.ends_at > ${now}`
        : sql`e.status in ('SCHEDULED', 'PUBLISHED') and e.starts_at > ${now}`;
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      status: string;
      starts_at: Date;
      ends_at: Date | null;
      duration_minutes: number;
      category_name: string;
      level_name: string;
      confirmed_registrations: Count;
      attempts_total: Count;
      attempts_in_progress: Count;
      attempts_submitted: Count;
      attempts_abandoned: Count;
      attempts_disqualified: Count;
    }>`
      select
        e.id, e.code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes,
        c.name as category_name, l.name as level_name,
        coalesce(r.confirmed, 0) as confirmed_registrations,
        coalesce(a.total, 0) as attempts_total,
        coalesce(a.in_progress, 0) as attempts_in_progress,
        coalesce(a.submitted, 0) as attempts_submitted,
        coalesce(a.abandoned, 0) as attempts_abandoned,
        coalesce(a.disqualified, 0) as attempts_disqualified
      from exams e
      join student_categories c on c.id = e.category_id
      join exam_levels l on l.id = e.exam_level_id
      left join lateral (
        select count(*) as confirmed
        from exam_registrations
        where exam_id = e.id and status = 'CONFIRMED'
      ) r on true
      left join lateral (
        select
          count(*) as total,
          count(*) filter (where status = 'IN_PROGRESS') as in_progress,
          count(*) filter (where status in ('SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED')) as submitted,
          count(*) filter (where status = 'ABANDONED') as abandoned,
          count(*) filter (where status = 'DISQUALIFIED') as disqualified
        from exam_attempts
        where exam_id = e.id
      ) a on true
      where e.organization_id = ${tenant.organizationId} and ${condition}
      order by e.starts_at, e.title, e.id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  async examPhaseTotals(tenant: TenantRef, now: Date) {
    const { rows } = await sql<{ live: Count; upcoming: Count }>`
      select
        count(*) filter (
          where status = 'PUBLISHED' and starts_at <= ${now} and ends_at > ${now}
        ) as live,
        count(*) filter (where status in ('SCHEDULED', 'PUBLISHED') and starts_at > ${now}) as upcoming
      from exams
      where organization_id = ${tenant.organizationId}
    `.execute(this.db);
    return rows[0] ?? { live: '0', upcoming: '0' };
  }

  // --- proctoring -----------------------------------------------------------------------------

  /**
   * Proctoring flags waiting for an admin decision: snapshots the analysis flagged (non-empty
   * `flags`) whose `review_status` is still PENDING. Served by `ix_proctoring_snapshots_review_queue`.
   */
  async pendingProctoringReview(tenant: TenantRef) {
    const { rows } = await sql<{
      pending_flags: Count;
      attempts: Count;
      exams: Count;
      oldest_captured_at: Date | null;
    }>`
      select
        count(*) as pending_flags,
        count(distinct p.attempt_id) as attempts,
        count(distinct a.exam_id) as exams,
        min(p.captured_at) as oldest_captured_at
      from proctoring_snapshots p
      join exam_attempts a on a.id = p.attempt_id
      where p.organization_id = ${tenant.organizationId}
        and p.review_status = 'PENDING'
        and cardinality(p.flags) > 0
    `.execute(this.db);
    return rows[0] ?? { pending_flags: '0', attempts: '0', exams: '0', oldest_captured_at: null };
  }
}

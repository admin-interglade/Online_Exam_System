import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { ReportingPeriod } from '../admin-dashboard/index.js';
import type { OrganizationScope } from '../organization-dashboard/index.js';

import {
  EXPORT_LIST_LIMIT,
  EXPORT_LOCK_TIMEOUT_MINUTES,
  type ExportFormat,
  type ExportType,
  type ShareDeliveryStatus,
} from './school-performance.rules.js';
import type {
  SchoolPerformanceExportRow,
  SchoolPerformanceShareRow,
} from './school-performance.tables.js';

/**
 * Data access for School Performance Comparison (ADR 0019). EVERY query filters by the caller's
 * organization (from the session, or from the export/share row created from it). Cross-school
 * figures leave the database as aggregates only: counts, averages, school names, exam titles and
 * section names, never a student's name, id or score.
 *
 * Tables of other modules are read with Kysely's `sql` template (every value bound), as the
 * dashboards do (ADRs 0007, 0012, 0015). The performance figure is the one of the Organization
 * Admin dashboard's top-schools widget: per school, student and exam, the BEST published
 * percentage, and PASS if any published result for that exam passed. PostgreSQL returns
 * `count(*)` and `numeric` as strings; the service converts them.
 */
type Count = string;
type Numeric = string;

export interface Filters {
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

function equals(column: string, value: string | undefined): RawBuilder<boolean> {
  return value === undefined ? sql<boolean>`true` : sql<boolean>`${sql.ref(column)} = ${value}`;
}

/**
 * Exams in scope: started in the period and by `now` (the dashboards' rule), at the level, the
 * exam and (the exam's) category asked for.
 */
function examInScope(alias: string, period: PeriodFilter, now: Date, filters: Filters) {
  const startsAt = sql.ref(`${alias}.starts_at`);
  return sql<boolean>`${startsAt} >= ${startOfDay(period.range.from, period.timeZone)}
    and ${startsAt} < ${endOfDay(period.range.to, period.timeZone)}
    and ${startsAt} <= ${now}
    and ${equals(`${alias}.exam_level_id`, filters.examLevelId)}
    and ${equals(`${alias}.id`, filters.examId)}
    and ${equals(`${alias}.category_id`, filters.categoryId)}`;
}

/** A level whose PASS qualifies for a higher active level of the organization. */
const QUALIFYING_LEVEL = sql<boolean>`exists (
  select 1 from exam_levels nl
  where nl.organization_id = l.organization_id and nl.is_active and nl.sequence > l.sequence
)`;

export interface SchoolFiguresRow {
  school_id: string;
  code: string | null;
  name: string;
  is_active: boolean;
  registered: Count;
  appeared: Count;
  results: Count;
  passed: Count;
  average: Numeric | null;
  /** Unrounded, for organization-wide means weighted by results. */
  average_raw: Numeric | null;
  qualifiers: Count;
}

export interface LevelQualifiersRow {
  school_id: string;
  exam_level_id: string;
  students_with_results: Count;
  qualifiers: Count;
}

export interface SectionRow {
  school_id: string | null;
  section: string | null;
  average: Numeric | null;
  students: Count;
}

export interface SchoolExamRow {
  exam_id: string;
  code: string;
  title: string;
  starts_at: Date;
  level_name: string;
  registered: Count;
  appeared: Count;
  results: Count;
  passed: Count;
  average: Numeric | null;
}

export interface RecipientRow {
  id: string;
  email: string;
  name: string | null;
}

export class SchoolPerformanceRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- reference data ------------------------------------------------------------------------

  async schools(scope: OrganizationScope) {
    const { rows } = await sql<{
      id: string;
      code: string | null;
      name: string;
      is_active: boolean;
    }>`
      select id, code, name, is_active from schools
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
      is_active: boolean;
    }>`
      select id, code, name, is_active from schools
      where id = ${schoolId} and organization_id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async categories(scope: OrganizationScope) {
    const { rows } = await sql<{ id: string; name: string; is_active: boolean }>`
      select id, name, is_active from student_categories
      where organization_id = ${scope.organizationId}
      order by priority, name, id
    `.execute(this.db);
    return rows;
  }

  async levels(scope: OrganizationScope) {
    const { rows } = await sql<{ id: string; name: string; sequence: number; is_active: boolean }>`
      select id, name, sequence, is_active from exam_levels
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
      select id, code, title, exam_level_id, category_id, starts_at from exams
      where organization_id = ${scope.organizationId} and status <> 'DRAFT'
      order by starts_at desc nulls last, title, id
      limit ${limit}
    `.execute(this.db);
    return rows;
  }

  async exam(scope: OrganizationScope, examId: string) {
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      starts_at: Date | null;
      exam_level_id: string;
      level_name: string;
      category_id: string;
      category_name: string;
    }>`
      select e.id, e.code, e.title, e.starts_at, e.exam_level_id, l.name as level_name,
        e.category_id, c.name as category_name
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      join student_categories c on c.id = e.category_id
      where e.id = ${examId} and e.organization_id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  /** Which filter ids belong to the organization; the exam's own level and category. */
  async filterRecords(scope: OrganizationScope, filters: Filters) {
    const none = '00000000-0000-0000-0000-000000000000';
    const { rows } = await sql<{
      category: boolean;
      level: boolean;
      exam_level_id: string | null;
      exam_category_id: string | null;
    }>`
      select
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

  /** The ids among `schoolIds` that are schools of the organization. */
  async knownSchools(scope: OrganizationScope, schoolIds: readonly string[]): Promise<string[]> {
    if (schoolIds.length === 0) return [];
    const { rows } = await sql<{ id: string }>`
      select id from schools
      where organization_id = ${scope.organizationId} and id = any(${[...schoolIds]}::uuid[])
    `.execute(this.db);
    return rows.map((row) => row.id);
  }

  // --- performance figures -------------------------------------------------------------------

  /**
   * Per school of the organization (inactive and silent ones too; the service decides who is
   * ranked): CONFIRMED registrations and how many appeared, published results (student × exam,
   * best result), passes, the mean best percentage and qualifiers (unique students per
   * qualifying level, summed over levels).
   */
  async schoolFigures(
    scope: OrganizationScope,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
  ): Promise<SchoolFiguresRow[]> {
    const { rows } = await sql<SchoolFiguresRow>`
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
          and ${examInScope('e', period, now, filters)}
        group by r.school_id
      ),
      best as (
        select x.school_id, x.student_id, x.exam_id, e.exam_level_id,
          max(x.percentage) as percentage,
          bool_or(x.outcome = 'PASS') as passed
        from results x
        join exams e on e.id = x.exam_id
        where x.organization_id = ${scope.organizationId}
          and x.status = 'PUBLISHED'
          and x.school_id is not null
          and ${examInScope('e', period, now, filters)}
        group by x.school_id, x.student_id, x.exam_id, e.exam_level_id
      ),
      perf as (
        select school_id, count(*) as results, count(*) filter (where passed) as passed,
          avg(percentage) as average
        from best group by school_id
      ),
      qual as (
        select q.school_id, sum(q.students) as qualifiers
        from (
          select b.school_id, b.exam_level_id, count(distinct b.student_id) as students
          from best b
          join exam_levels l on l.id = b.exam_level_id
          where b.passed and ${QUALIFYING_LEVEL}
          group by b.school_id, b.exam_level_id
        ) q
        group by q.school_id
      )
      select s.id as school_id, s.code, s.name, s.is_active,
        coalesce(regs.registered, 0) as registered,
        coalesce(regs.appeared, 0) as appeared,
        coalesce(perf.results, 0) as results,
        coalesce(perf.passed, 0) as passed,
        round(perf.average, 2)::text as average,
        perf.average::text as average_raw,
        coalesce(qual.qualifiers, 0) as qualifiers
      from schools s
      left join regs on regs.school_id = s.id
      left join perf on perf.school_id = s.id
      left join qual on qual.school_id = s.id
      where s.organization_id = ${scope.organizationId}
      order by s.name, s.id
    `.execute(this.db);
    return rows;
  }

  /** Per school and exam level: students with a published result and those qualifying. */
  async levelQualifiers(
    scope: OrganizationScope,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
    schoolIds?: readonly string[],
  ): Promise<LevelQualifiersRow[]> {
    const schoolFilter =
      schoolIds === undefined
        ? sql<boolean>`true`
        : sql<boolean>`x.school_id = any(${[...schoolIds]}::uuid[])`;
    const { rows } = await sql<LevelQualifiersRow>`
      with best as (
        select x.school_id, x.student_id, x.exam_id, e.exam_level_id,
          bool_or(x.outcome = 'PASS') as passed
        from results x
        join exams e on e.id = x.exam_id
        where x.organization_id = ${scope.organizationId}
          and x.status = 'PUBLISHED'
          and x.school_id is not null
          and ${schoolFilter}
          and ${examInScope('e', period, now, filters)}
        group by x.school_id, x.student_id, x.exam_id, e.exam_level_id
      )
      select b.school_id, b.exam_level_id,
        count(distinct b.student_id) as students_with_results,
        count(distinct b.student_id) filter (where b.passed) as qualifiers
      from best b
      group by b.school_id, b.exam_level_id
    `.execute(this.db);
    return rows;
  }

  /**
   * Section averages for ONE exam: per school (and organization-wide, `school_id` null), the
   * whole exam (`section` null) and each section. Each student counts once, through their best
   * published result for the exam (highest percentage, then latest published). Section
   * percentage = marks obtained ÷ section total × 100, so sections with different maximum marks
   * share one 0–100 scale.
   */
  async sections(scope: OrganizationScope, examId: string): Promise<SectionRow[]> {
    const { rows } = await sql<SectionRow>`
      with best as (
        select distinct on (x.school_id, x.student_id) x.id, x.school_id, x.percentage
        from results x
        where x.organization_id = ${scope.organizationId} and x.exam_id = ${examId}
          and x.status = 'PUBLISHED' and x.school_id is not null
        order by x.school_id, x.student_id, x.percentage desc, x.published_at desc, x.id desc
      ),
      scores as (
        select b.school_id, null::text as section, b.percentage::numeric as pct from best b
        union all
        select b.school_id, s.section, (s.marks_obtained / s.total_marks * 100)::numeric as pct
        from best b join result_section_scores s on s.result_id = b.id
        where s.total_marks > 0
      )
      select school_id, section, round(avg(pct), 2)::text as average, count(*) as students
      from scores
      group by grouping sets ((school_id, section), (section))
      order by school_id nulls first, section nulls first
    `.execute(this.db);
    return rows;
  }

  /** Every section name the exam's published results have, in name order. */
  async examSections(scope: OrganizationScope, examId: string): Promise<string[]> {
    const { rows } = await sql<{ section: string }>`
      select distinct s.section
      from result_section_scores s
      join results x on x.id = s.result_id
      where x.organization_id = ${scope.organizationId} and x.exam_id = ${examId}
        and x.status = 'PUBLISHED'
      order by s.section
    `.execute(this.db);
    return rows.map((row) => row.section);
  }

  /** One school's figures per exam in scope (school detail). */
  async schoolExams(
    scope: OrganizationScope,
    schoolId: string,
    period: PeriodFilter,
    now: Date,
    filters: Filters,
  ): Promise<SchoolExamRow[]> {
    const { rows } = await sql<SchoolExamRow>`
      with regs as (
        select r.exam_id, count(*) as registered,
          count(*) filter (
            where exists (select 1 from exam_attempts a where a.registration_id = r.id)
          ) as appeared
        from exam_registrations r
        join exams e on e.id = r.exam_id
        where r.organization_id = ${scope.organizationId} and r.school_id = ${schoolId}
          and r.status = 'CONFIRMED' and ${examInScope('e', period, now, filters)}
        group by r.exam_id
      ),
      best as (
        select x.exam_id, x.student_id, max(x.percentage) as percentage,
          bool_or(x.outcome = 'PASS') as passed
        from results x
        join exams e on e.id = x.exam_id
        where x.organization_id = ${scope.organizationId} and x.school_id = ${schoolId}
          and x.status = 'PUBLISHED' and ${examInScope('e', period, now, filters)}
        group by x.exam_id, x.student_id
      ),
      perf as (
        select exam_id, count(*) as results, count(*) filter (where passed) as passed,
          avg(percentage) as average
        from best group by exam_id
      )
      select e.id as exam_id, e.code, e.title, e.starts_at, l.name as level_name,
        coalesce(regs.registered, 0) as registered,
        coalesce(regs.appeared, 0) as appeared,
        coalesce(perf.results, 0) as results,
        coalesce(perf.passed, 0) as passed,
        round(perf.average, 2)::text as average
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      left join regs on regs.exam_id = e.id
      left join perf on perf.exam_id = e.id
      where e.organization_id = ${scope.organizationId}
        and (regs.exam_id is not null or perf.exam_id is not null)
      order by e.starts_at desc, e.title, e.id
    `.execute(this.db);
    return rows;
  }

  /** Active School Admins of the school: the only possible recipients of a shared report. */
  async schoolAdmins(scope: OrganizationScope, schoolId: string): Promise<RecipientRow[]> {
    const { rows } = await sql<RecipientRow>`
      select u.id, u.email, u.display_name as name
      from users u
      join user_roles ur on ur.user_id = u.id and ur.role_code = 'SCHOOL_ADMIN'
      where u.organization_id = ${scope.organizationId} and u.school_id = ${schoolId}
        and u.status = 'ACTIVE' and u.email is not null
      order by u.display_name nulls last, u.email, u.id
    `.execute(this.db);
    return rows;
  }

  // --- exports -------------------------------------------------------------------------------

  async insertExport(values: {
    scope: OrganizationScope;
    requestedBy: string;
    reportType: ExportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }): Promise<SchoolPerformanceExportRow> {
    return this.db
      .insertInto('school_performance_exports')
      .values({
        organization_id: values.scope.organizationId,
        requested_by: values.requestedBy,
        report_type: values.reportType,
        format: values.format,
        filters: JSON.stringify(values.filters),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** The same request by the same admin still waiting or running (double clicks). */
  findOpenDuplicate(values: {
    scope: OrganizationScope;
    requestedBy: string;
    reportType: ExportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }): Promise<SchoolPerformanceExportRow | undefined> {
    return this.db
      .selectFrom('school_performance_exports')
      .selectAll()
      .where('organization_id', '=', values.scope.organizationId)
      .where('requested_by', '=', values.requestedBy)
      .where('report_type', '=', values.reportType)
      .where('format', '=', values.format)
      .where('status', 'in', ['PENDING', 'PROCESSING'])
      .where(sql<boolean>`filters = ${JSON.stringify(values.filters)}::jsonb`)
      .orderBy('requested_at', 'desc')
      .executeTakeFirst();
  }

  listExports(scope: OrganizationScope): Promise<SchoolPerformanceExportRow[]> {
    return this.db
      .selectFrom('school_performance_exports')
      .selectAll()
      .where('organization_id', '=', scope.organizationId)
      .orderBy('requested_at', 'desc')
      .orderBy('id', 'desc')
      .limit(EXPORT_LIST_LIMIT)
      .execute();
  }

  findExport(scope: OrganizationScope, id: string) {
    return this.db
      .selectFrom('school_performance_exports')
      .selectAll()
      .where('id', '=', id)
      .where('organization_id', '=', scope.organizationId)
      .executeTakeFirst();
  }

  /** Claims the oldest PENDING export (or a stale PROCESSING one); safe across instances. */
  async claimNext(now: Date): Promise<SchoolPerformanceExportRow | undefined> {
    const staleBefore = new Date(now.getTime() - EXPORT_LOCK_TIMEOUT_MINUTES * 60_000);
    const { rows } = await sql<SchoolPerformanceExportRow>`
      update school_performance_exports
      set status = 'PROCESSING', attempts = attempts + 1, locked_at = ${now},
        started_at = coalesce(started_at, ${now})
      where id = (
        select id from school_performance_exports
        where status = 'PENDING' or (status = 'PROCESSING' and locked_at < ${staleBefore})
        order by requested_at, id
        for update skip locked
        limit 1
      )
      returning *
    `.execute(this.db);
    return rows[0];
  }

  async complete(
    id: string,
    values: {
      rowCount: number;
      fileName: string;
      storageKey: string;
      contentType: string;
      sizeBytes: number;
      sha256: string;
      completedAt: Date;
      expiresAt: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('school_performance_exports')
      .set({
        status: 'COMPLETED',
        row_count: values.rowCount,
        file_name: values.fileName,
        storage_key: values.storageKey,
        content_type: values.contentType,
        size_bytes: values.sizeBytes,
        sha256: values.sha256,
        completed_at: values.completedAt,
        expires_at: values.expiresAt,
        locked_at: null,
        error_code: null,
        error_message: null,
      })
      .where('id', '=', id)
      .execute();
  }

  async fail(id: string, values: { code: string; message: string; at: Date }): Promise<void> {
    await this.db
      .updateTable('school_performance_exports')
      .set({
        status: 'FAILED',
        error_code: values.code,
        error_message: values.message.slice(0, 500),
        completed_at: values.at,
        locked_at: null,
      })
      .where('id', '=', id)
      .execute();
  }

  async requeue(id: string): Promise<void> {
    await this.db
      .updateTable('school_performance_exports')
      .set({ status: 'PENDING', locked_at: null })
      .where('id', '=', id)
      .execute();
  }

  expiredExports(now: Date, limit: number) {
    return this.db
      .selectFrom('school_performance_exports')
      .select(['id', 'storage_key'])
      .where('status', '=', 'COMPLETED')
      .where('expires_at', '<=', now)
      .orderBy('expires_at')
      .limit(limit)
      .execute();
  }

  async markExpired(id: string): Promise<void> {
    await this.db
      .updateTable('school_performance_exports')
      .set({ status: 'EXPIRED', storage_key: null })
      .where('id', '=', id)
      .execute();
  }

  // --- shares --------------------------------------------------------------------------------

  findShareByRequest(scope: OrganizationScope, sharedBy: string, requestId: string) {
    return this.db
      .selectFrom('school_performance_shares')
      .selectAll()
      .where('organization_id', '=', scope.organizationId)
      .where('shared_by', '=', sharedBy)
      .where('request_id', '=', requestId)
      .executeTakeFirst();
  }

  insertShare(values: {
    scope: OrganizationScope;
    schoolId: string;
    sharedBy: string;
    requestId: string;
    filters: Record<string, unknown>;
    snapshot: Record<string, unknown>;
    message: string | null;
    at: Date;
  }): Promise<SchoolPerformanceShareRow> {
    return this.db
      .insertInto('school_performance_shares')
      .values({
        organization_id: values.scope.organizationId,
        school_id: values.schoolId,
        shared_by: values.sharedBy,
        request_id: values.requestId,
        filters: JSON.stringify(values.filters),
        snapshot: JSON.stringify(values.snapshot),
        message: values.message,
        shared_at: values.at,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  async insertRecipients(
    shareId: string,
    recipients: readonly { userId: string; email: string }[],
  ): Promise<void> {
    if (recipients.length === 0) return;
    await this.db
      .insertInto('school_performance_share_recipients')
      .values(
        recipients.map((recipient) => ({
          share_id: shareId,
          user_id: recipient.userId,
          email: recipient.email,
          // Recorded as FAILED until the email provider accepts the message.
          delivery_status: 'FAILED',
        })),
      )
      .execute();
  }

  async markDelivered(shareId: string, userId: string, at: Date): Promise<void> {
    await this.db
      .updateTable('school_performance_share_recipients')
      .set({ delivery_status: 'SENT', delivered_at: at })
      .where('share_id', '=', shareId)
      .where('user_id', '=', userId)
      .execute();
  }

  async recipients(shareIds: readonly string[]) {
    if (shareIds.length === 0) return [];
    const { rows } = await sql<{
      share_id: string;
      user_id: string;
      email: string;
      name: string | null;
      delivery_status: ShareDeliveryStatus;
      delivered_at: Date | null;
      viewed_at: Date | null;
    }>`
      select r.share_id, r.user_id, r.email, u.display_name as name, r.delivery_status,
        r.delivered_at, r.viewed_at
      from school_performance_share_recipients r
      join users u on u.id = r.user_id
      where r.share_id = any(${[...shareIds]}::uuid[])
      order by u.display_name nulls last, r.email
    `.execute(this.db);
    return rows;
  }

  async listShares(
    scope: OrganizationScope,
    options: { schoolId?: string | undefined; limit: number; offset: number },
  ) {
    const { rows } = await sql<
      SchoolPerformanceShareRow & {
        school_name: string;
        shared_by_name: string | null;
        total: Count;
      }
    >`
      select sh.*, s.name as school_name, u.display_name as shared_by_name,
        count(*) over () as total
      from school_performance_shares sh
      join schools s on s.id = sh.school_id
      left join users u on u.id = sh.shared_by
      where sh.organization_id = ${scope.organizationId}
        and ${equals('sh.school_id', options.schoolId)}
      order by sh.shared_at desc, sh.id desc
      limit ${options.limit} offset ${options.offset}
    `.execute(this.db);
    return rows;
  }

  async findShare(scope: OrganizationScope, id: string, schoolId?: string) {
    const { rows } = await sql<
      SchoolPerformanceShareRow & { school_name: string; shared_by_name: string | null }
    >`
      select sh.*, s.name as school_name, u.display_name as shared_by_name
      from school_performance_shares sh
      join schools s on s.id = sh.school_id
      left join users u on u.id = sh.shared_by
      where sh.id = ${id} and sh.organization_id = ${scope.organizationId}
        and ${equals('sh.school_id', schoolId)}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async markViewed(shareId: string, userId: string, at: Date): Promise<void> {
    await this.db
      .updateTable('school_performance_share_recipients')
      .set({ viewed_at: at })
      .where('share_id', '=', shareId)
      .where('user_id', '=', userId)
      .where('viewed_at', 'is', null)
      .execute();
  }
}

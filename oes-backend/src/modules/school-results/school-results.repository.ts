import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { ExportFormat, ReportType, SchoolScope } from './school-results.rules.js';
import { EXPORT_LIST_LIMIT, EXPORT_LOCK_TIMEOUT_MINUTES } from './school-results.rules.js';
import type { ResultSortField } from './school-results.schemas.js';
import type { SchoolReportExportRow } from './school-results.tables.js';

/**
 * Data access for School Results and Reports. EVERY school-level query filters by the caller's
 * organization AND school (`scope`, from the session, or from the export row, which was created
 * from the session). The section comparison reads the organization's published results for one
 * exam but returns only aggregates: no other school's rows, ids or students leave the database.
 *
 * Tables of other modules (`results`, `result_section_scores`, `exams`, `exam_levels`,
 * `student_profiles`, `schools`) are read with Kysely's `sql` template (every value bound), as
 * the dashboards do (ADR 0007); the PostgreSQL integration test runs every query. PostgreSQL
 * returns `numeric` and `count(*)` as strings; the service converts them.
 */

type Numeric = string;

export interface ResultRecordFilters {
  readonly examId?: string | undefined;
  readonly examLevelId?: string | undefined;
  readonly grade?: number | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly resultStatus?: string | undefined;
  readonly qualificationStatus?: string | undefined;
  /** Only exams whose level has a higher active level (the qualified-students view). */
  readonly progressionOnly?: boolean;
}

export interface ResultRecordRow {
  student_id: string;
  full_name: string;
  grade: number;
  exam_id: string;
  exam_code: string;
  exam_title: string;
  exam_date: string | null;
  level_id: string;
  level_code: string;
  level_name: string;
  level_sequence: number;
  status: string;
  outcome: 'PASS' | 'FAIL' | 'DISQUALIFIED';
  marks_obtained: Numeric;
  total_marks: Numeric;
  percentage: Numeric;
  published_at: Date | null;
  next_id: string | null;
  next_code: string | null;
  next_name: string | null;
  next_sequence: number | null;
}

export interface ComparisonRow {
  section: string | null;
  school_avg: Numeric | null;
  school_students: string;
  overall_avg: Numeric | null;
  overall_students: string;
}

const SORT_SQL: Readonly<Record<ResultSortField, RawBuilder<unknown>>> = {
  examDate: sql`starts_at`,
  studentName: sql`lower(full_name)`,
  grade: sql`grade`,
  score: sql`case when status = 'PUBLISHED' then percentage end`,
};

/**
 * One row per student and exam at the school: the student's RESULT OF RECORD, i.e. the latest
 * PUBLISHED result (retries included), or, when none is published yet, the latest computed one
 * (shown as PENDING without marks). Derived statuses are computed here so filters and pages are
 * applied in SQL; the service maps them with the same rules (school-results.rules.ts).
 */
function recordsCte(scope: SchoolScope, timeZone: string) {
  return sql`
    picked as (
      select distinct on (r.student_id, r.exam_id)
        r.student_id, r.exam_id, r.status, r.outcome, r.marks_obtained, r.total_marks,
        r.percentage, r.published_at
      from results r
      where r.organization_id = ${scope.organizationId} and r.school_id = ${scope.schoolId}
      order by r.student_id, r.exam_id, (r.status = 'PUBLISHED') desc,
        r.published_at desc nulls last, r.computed_at desc, r.id desc
    ),
    records as (
      select p.*, sp.full_name, sp.grade,
        e.code as exam_code, e.title as exam_title, e.starts_at,
        to_char((e.starts_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as exam_date,
        l.id as level_id, l.code as level_code, l.name as level_name,
        l.sequence as level_sequence,
        case when p.status = 'PUBLISHED' then p.outcome else 'PENDING' end as result_status,
        case
          when p.status <> 'PUBLISHED' then 'PENDING'
          when p.outcome = 'PASS' then 'QUALIFIED'
          else 'NOT_QUALIFIED'
        end as qualification_status,
        nl.id as next_id, nl.code as next_code, nl.name as next_name,
        nl.sequence as next_sequence
      from picked p
      join exams e on e.id = p.exam_id and e.organization_id = ${scope.organizationId}
      join exam_levels l on l.id = e.exam_level_id
      join student_profiles sp
        on sp.user_id = p.student_id and sp.organization_id = ${scope.organizationId}
      left join lateral (
        select x.id, x.code, x.name, x.sequence
        from exam_levels x
        where x.organization_id = ${scope.organizationId} and x.is_active
          and x.sequence > l.sequence
        order by x.sequence
        limit 1
      ) nl on true
    )
  `;
}

function recordsWhere(filters: ResultRecordFilters): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [sql`true`];
  if (filters.examId) parts.push(sql`exam_id = ${filters.examId}`);
  if (filters.examLevelId) parts.push(sql`level_id = ${filters.examLevelId}`);
  if (filters.grade !== undefined) parts.push(sql`grade = ${filters.grade}`);
  if (filters.from && filters.to) {
    parts.push(sql`exam_date between ${filters.from} and ${filters.to}`);
  }
  if (filters.resultStatus) parts.push(sql`result_status = ${filters.resultStatus}`);
  if (filters.qualificationStatus) {
    parts.push(sql`qualification_status = ${filters.qualificationStatus}`);
  }
  if (filters.progressionOnly) parts.push(sql`next_id is not null`);
  return sql.join(parts, sql` and `);
}

export class SchoolResultsRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- options ----------------------------------------------------------------------------------

  async school(scope: SchoolScope) {
    const { rows } = await sql<{ id: string; code: string | null; name: string }>`
      select id, code, name from schools
      where id = ${scope.schoolId} and organization_id = ${scope.organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  async grades(scope: SchoolScope): Promise<number[]> {
    const { rows } = await sql<{ grade: number }>`
      select distinct grade from student_profiles
      where organization_id = ${scope.organizationId} and school_id = ${scope.schoolId}
      order by grade
    `.execute(this.db);
    return rows.map((row) => row.grade);
  }

  async levels(organizationId: string) {
    const { rows } = await sql<{
      id: string;
      code: string;
      name: string;
      sequence: number;
      is_active: boolean;
    }>`
      select id, code, name, sequence, is_active from exam_levels
      where organization_id = ${organizationId}
      order by sequence
    `.execute(this.db);
    return rows;
  }

  /** Exams the school has at least one result for, latest first. */
  async examsWithResults(scope: SchoolScope, timeZone: string) {
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      exam_level_id: string;
      exam_date: string | null;
    }>`
      select e.id, e.code, e.title, e.exam_level_id,
        to_char((e.starts_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as exam_date
      from exams e
      where e.organization_id = ${scope.organizationId}
        and exists (
          select 1 from results r
          where r.exam_id = e.id and r.organization_id = ${scope.organizationId}
            and r.school_id = ${scope.schoolId}
        )
      order by e.starts_at desc nulls last, e.code
      limit 200
    `.execute(this.db);
    return rows;
  }

  // --- results and qualified students -----------------------------------------------------------

  async records(
    scope: SchoolScope,
    timeZone: string,
    filters: ResultRecordFilters,
    sort: readonly { field: ResultSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ): Promise<ResultRecordRow[]> {
    const order = sql.join(
      [
        ...sort.map(({ field, direction }) =>
          direction === 'asc'
            ? sql`${SORT_SQL[field]} asc nulls last`
            : sql`${SORT_SQL[field]} desc nulls last`,
        ),
        sql`student_id`,
        sql`exam_id`,
      ],
      sql`, `,
    );
    const { rows } = await sql<ResultRecordRow>`
      with ${recordsCte(scope, timeZone)}
      select student_id, full_name, grade, exam_id, exam_code, exam_title, exam_date, level_id,
        level_code, level_name, level_sequence, status, outcome, marks_obtained, total_marks,
        percentage, published_at, next_id, next_code, next_name, next_sequence
      from records
      where ${recordsWhere(filters)}
      order by ${order}
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return rows;
  }

  async countRecords(
    scope: SchoolScope,
    timeZone: string,
    filters: ResultRecordFilters,
  ): Promise<number> {
    const { rows } = await sql<{ total: string }>`
      with ${recordsCte(scope, timeZone)}
      select count(*) as total from records where ${recordsWhere(filters)}
    `.execute(this.db);
    return Number(rows[0]?.total ?? 0);
  }

  // --- section performance ----------------------------------------------------------------------

  async exam(organizationId: string, examId: string, timeZone: string) {
    const { rows } = await sql<{
      id: string;
      code: string;
      title: string;
      exam_date: string | null;
      level_id: string;
      level_code: string;
      level_name: string;
      level_sequence: number;
    }>`
      select e.id, e.code, e.title,
        to_char((e.starts_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as exam_date,
        l.id as level_id, l.code as level_code, l.name as level_name, l.sequence as level_sequence
      from exams e join exam_levels l on l.id = e.exam_level_id
      where e.id = ${examId} and e.organization_id = ${organizationId}
    `.execute(this.db);
    return rows[0] ?? null;
  }

  /**
   * School and organization averages for one exam, overall (`section` null) and per section.
   * Population: each student's latest PUBLISHED result for the exam (retries are not counted
   * twice), optionally limited to one grade on both sides. Section percentage = marks obtained ÷
   * section total × 100 per student, then averaged.
   */
  async comparison(
    scope: SchoolScope,
    examId: string,
    grade: number | undefined,
  ): Promise<ComparisonRow[]> {
    const gradeFilter = grade === undefined ? sql`true` : sql`sp.grade = ${grade}`;
    const { rows } = await sql<ComparisonRow>`
      with best as (
        select distinct on (r.student_id) r.id, r.school_id, r.percentage
        from results r
        join student_profiles sp
          on sp.user_id = r.student_id and sp.organization_id = r.organization_id
        where r.organization_id = ${scope.organizationId} and r.exam_id = ${examId}
          and r.status = 'PUBLISHED' and ${gradeFilter}
        order by r.student_id, r.published_at desc, r.computed_at desc, r.id desc
      ),
      scores as (
        select null::text as section, b.school_id, b.percentage::numeric as pct
        from best b
        union all
        select s.section, b.school_id, (s.marks_obtained / s.total_marks * 100)::numeric as pct
        from best b join result_section_scores s on s.result_id = b.id
      )
      select section,
        avg(pct) filter (where school_id = ${scope.schoolId}) as school_avg,
        count(*) filter (where school_id = ${scope.schoolId}) as school_students,
        avg(pct) as overall_avg,
        count(*) as overall_students
      from scores
      group by section
      order by section nulls first
    `.execute(this.db);
    return rows;
  }

  // --- exports ----------------------------------------------------------------------------------

  async insertExport(values: {
    scope: SchoolScope;
    requestedBy: string;
    reportType: ReportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }): Promise<SchoolReportExportRow> {
    return this.db
      .insertInto('school_report_exports')
      .values({
        organization_id: values.scope.organizationId,
        school_id: values.scope.schoolId,
        requested_by: values.requestedBy,
        report_type: values.reportType,
        format: values.format,
        filters: JSON.stringify(values.filters),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** The same request by the same admin that is still waiting or running (double clicks). */
  async findOpenDuplicate(values: {
    scope: SchoolScope;
    requestedBy: string;
    reportType: ReportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }): Promise<SchoolReportExportRow | undefined> {
    return this.db
      .selectFrom('school_report_exports')
      .selectAll()
      .where('organization_id', '=', values.scope.organizationId)
      .where('school_id', '=', values.scope.schoolId)
      .where('requested_by', '=', values.requestedBy)
      .where('report_type', '=', values.reportType)
      .where('format', '=', values.format)
      .where('status', 'in', ['PENDING', 'PROCESSING'])
      .where(sql<boolean>`filters = ${JSON.stringify(values.filters)}::jsonb`)
      .orderBy('requested_at', 'desc')
      .executeTakeFirst();
  }

  listExports(scope: SchoolScope): Promise<SchoolReportExportRow[]> {
    return this.db
      .selectFrom('school_report_exports')
      .selectAll()
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .orderBy('requested_at', 'desc')
      .orderBy('id', 'desc')
      .limit(EXPORT_LIST_LIMIT)
      .execute();
  }

  findExport(scope: SchoolScope, id: string): Promise<SchoolReportExportRow | undefined> {
    return this.db
      .selectFrom('school_report_exports')
      .selectAll()
      .where('id', '=', id)
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .executeTakeFirst();
  }

  /**
   * Claims the oldest PENDING export, or a PROCESSING one whose worker went silent, for this
   * worker. `SKIP LOCKED` lets several API instances poll safely.
   */
  async claimNext(now: Date): Promise<SchoolReportExportRow | undefined> {
    const staleBefore = new Date(now.getTime() - EXPORT_LOCK_TIMEOUT_MINUTES * 60_000);
    const { rows } = await sql<SchoolReportExportRow>`
      update school_report_exports
      set status = 'PROCESSING', attempts = attempts + 1, locked_at = ${now},
        started_at = coalesce(started_at, ${now})
      where id = (
        select id from school_report_exports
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
      .updateTable('school_report_exports')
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

  async fail(
    id: string,
    values: { code: string; message: string; rowCount: number | null; at: Date },
  ): Promise<void> {
    await this.db
      .updateTable('school_report_exports')
      .set({
        status: 'FAILED',
        error_code: values.code,
        error_message: values.message.slice(0, 500),
        row_count: values.rowCount,
        completed_at: values.at,
        locked_at: null,
      })
      .where('id', '=', id)
      .execute();
  }

  /** Back to the queue after an unexpected error (another try later). */
  async requeue(id: string): Promise<void> {
    await this.db
      .updateTable('school_report_exports')
      .set({ status: 'PENDING', locked_at: null })
      .where('id', '=', id)
      .execute();
  }

  /** COMPLETED exports past their expiry whose file has not been deleted yet. */
  expiredExports(now: Date, limit: number) {
    return this.db
      .selectFrom('school_report_exports')
      .select(['id', 'storage_key'])
      .where('status', '=', 'COMPLETED')
      .where('expires_at', '<=', now)
      .orderBy('expires_at')
      .limit(limit)
      .execute();
  }

  async markExpired(id: string): Promise<void> {
    await this.db
      .updateTable('school_report_exports')
      .set({ status: 'EXPIRED', storage_key: null })
      .where('id', '=', id)
      .where('status', '=', 'COMPLETED')
      .execute();
  }
}

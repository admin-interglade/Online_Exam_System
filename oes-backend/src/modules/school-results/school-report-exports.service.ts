import { createHash } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import type { Database } from '../../database/schema.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { todayInTimeZone } from '../auth/index.js';

import { type Cell, renderPdf, renderXlsx, type ReportTable } from './report-renderer.js';
import { SchoolResultsRepository } from './school-results.repository.js';
import {
  CONTENT_TYPES,
  effectiveExportStatus,
  EXPORT_MAX_ATTEMPTS,
  EXPORT_MAX_ROWS,
  EXPORT_RETENTION_HOURS,
  exportFileName,
  type ExportFormat,
  type ExportStatus,
  REPORT_TITLES,
  type ReportType,
  type SchoolScope,
} from './school-results.rules.js';
import type {
  CreateExportBody,
  ExportDto,
  ResultRowDto,
  SectionPerformanceDto,
  SectionPerformanceQuery,
} from './school-results.schemas.js';
import { SchoolResultsService, type SortSpec } from './school-results.service.js';
import type { SchoolReportExportRow } from './school-results.tables.js';

export interface SchoolReportExportsDeps {
  readonly db: Kysely<Database>;
  readonly storage: ObjectStorageProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  readonly now?: () => Date;
}

/** Expected failures of a generation, reported to the user as-is. */
class ExportFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly rowCount: number | null = null,
  ) {
    super(message);
  }
}

const RESULT_LABELS: Readonly<Record<string, string>> = {
  PASS: 'Pass',
  FAIL: 'Fail',
  DISQUALIFIED: 'Disqualified',
  PENDING: 'Pending',
};
const QUALIFICATION_LABELS: Readonly<Record<string, string>> = {
  QUALIFIED: 'Qualified',
  NOT_QUALIFIED: 'Not qualified',
  PENDING: 'Pending',
};

const HOUR_MS = 3_600_000;

/**
 * Asynchronous XLSX/PDF exports of the school's reports (ADR 0014). A request stores the
 * validated filters with the school from the session; the background job builds the file from
 * the same queries as the screen, keeps it in private object storage for
 * {@link EXPORT_RETENTION_HOURS} hours and deletes it afterwards. Files are only served through
 * `download`, which re-checks the school and the expiry.
 */
export class SchoolReportExportsService {
  private readonly results: SchoolResultsService;

  constructor(private readonly deps: SchoolReportExportsDeps) {
    this.results = new SchoolResultsService({
      db: deps.db,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new SchoolResultsRepository(this.deps.db);
  }

  /** Queues an export. The same open request by the same admin is returned instead (`replayed`). */
  async create(
    scope: SchoolScope,
    actorId: string,
    body: CreateExportBody,
  ): Promise<{ export: ExportDto; replayed: boolean }> {
    if (body.reportType === 'SECTION_PERFORMANCE') {
      // Fail fast on an exam outside the organization (404), as the screen does.
      const exam = await this.repository().exam(
        scope.organizationId,
        body.filters.examId,
        this.deps.timeZone,
      );
      if (!exam) throw AppError.notFound('exam');
    }
    const filters: Record<string, unknown> = {
      ...stripUndefined(body.filters),
      ...(body.reportType === 'RESULTS' && body.sort ? { sort: sortText(body.sort) } : {}),
    };
    const request = {
      scope,
      requestedBy: actorId,
      reportType: body.reportType,
      format: body.format,
      filters,
    };
    const repository = this.repository();
    const open = await repository.findOpenDuplicate(request);
    if (open) return { export: this.toDto(open), replayed: true };
    const row = await repository.insertExport(request);
    await this.deps.audit.record({
      action: 'school-results.export.requested',
      outcome: 'success',
      resource: { type: 'school-report-export', id: row.id },
      tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
      metadata: { reportType: row.report_type, format: row.format, filters },
    });
    return { export: this.toDto(row), replayed: false };
  }

  async list(scope: SchoolScope): Promise<ExportDto[]> {
    const rows = await this.repository().listExports(scope);
    return rows.map((row) => this.toDto(row));
  }

  async get(scope: SchoolScope, id: string): Promise<ExportDto> {
    const row = await this.repository().findExport(scope, id);
    if (!row) throw AppError.notFound('export');
    return this.toDto(row);
  }

  /** The finished file. 404 outside the school, 409 while not ready or after expiry. */
  async download(
    scope: SchoolScope,
    id: string,
  ): Promise<{ body: Uint8Array; contentType: string; fileName: string }> {
    const row = await this.repository().findExport(scope, id);
    if (!row) throw AppError.notFound('export');
    const status = effectiveExportStatus(row.status, row.expires_at, this.now());
    if (status === 'EXPIRED') {
      throw AppError.conflict('This export has expired. Create it again to download it.');
    }
    if (status !== 'COMPLETED' || !row.storage_key) {
      throw AppError.conflict('This export is not ready to download.');
    }
    const stored = await this.deps.storage.getObject(row.storage_key);
    if (!stored) {
      throw AppError.conflict('This export file is no longer available. Create it again.');
    }
    await this.deps.audit.record({
      action: 'school-results.export.downloaded',
      outcome: 'success',
      resource: { type: 'school-report-export', id: row.id },
      tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
      metadata: { reportType: row.report_type, format: row.format, rowCount: row.row_count },
    });
    return {
      body: stored.body,
      contentType: row.content_type ?? CONTENT_TYPES[row.format],
      fileName: row.file_name ?? exportFileName(row.report_type, row.format, 'report'),
    };
  }

  /** The background job: builds one export, or deletes expired files when the queue is empty. */
  job(): BackgroundJob {
    return {
      name: 'school-report-exports',
      runOnce: () => this.runOnce(),
      queue: { name: 'reports', source: 'school_report_exports' },
    };
  }

  async runOnce(): Promise<boolean> {
    const now = this.now();
    const repository = this.repository();
    const claimed = await repository.claimNext(now);
    if (!claimed) return (await this.purgeExpired(now)) > 0;
    const scope = { organizationId: claimed.organization_id, schoolId: claimed.school_id };

    if (claimed.attempts > EXPORT_MAX_ATTEMPTS) {
      await this.finishFailed(claimed, 'GENERATION_FAILED', 'The report could not be generated.');
      return true;
    }
    try {
      const table = await this.buildTable(claimed, now);
      const body =
        claimed.format === 'XLSX' ? await renderXlsx(table.table) : await renderPdf(table.table);
      const key = generateStorageKey(
        claimed.organization_id,
        'school-report-exports',
        claimed.format === 'XLSX' ? 'zip' : 'pdf',
      );
      const sha256 = createHash('sha256').update(body).digest('hex');
      await this.deps.storage.putObject({
        key,
        body,
        contentType: CONTENT_TYPES[claimed.format],
        checksumSha256: sha256,
      });
      const completedAt = this.now();
      await repository.complete(claimed.id, {
        rowCount: table.rowCount,
        fileName: exportFileName(
          claimed.report_type,
          claimed.format,
          todayInTimeZone(completedAt, this.deps.timeZone),
        ),
        storageKey: key,
        contentType: CONTENT_TYPES[claimed.format],
        sizeBytes: body.byteLength,
        sha256,
        completedAt,
        expiresAt: new Date(completedAt.getTime() + EXPORT_RETENTION_HOURS * HOUR_MS),
      });
      await this.deps.audit.record({
        action: 'school-results.export.completed',
        outcome: 'success',
        actor: { type: 'system' },
        resource: { type: 'school-report-export', id: claimed.id },
        tenant: scope,
        metadata: { reportType: claimed.report_type, format: claimed.format, rows: table.rowCount },
      });
    } catch (error: unknown) {
      if (error instanceof ExportFailure) {
        await this.finishFailed(claimed, error.code, error.message, error.rowCount);
      } else if (error instanceof AppError && error.statusCode === 404) {
        await this.finishFailed(claimed, 'NOT_FOUND', error.message);
      } else if (claimed.attempts >= EXPORT_MAX_ATTEMPTS) {
        this.deps.logger.error({ err: error, exportId: claimed.id }, 'report export failed');
        await this.finishFailed(claimed, 'GENERATION_FAILED', 'The report could not be generated.');
      } else {
        this.deps.logger.warn({ err: error, exportId: claimed.id }, 'report export will retry');
        await repository.requeue(claimed.id);
      }
    }
    return true;
  }

  /** Deletes files past their expiry and marks their exports EXPIRED. Returns how many. */
  async purgeExpired(now: Date): Promise<number> {
    const repository = this.repository();
    const expired = await repository.expiredExports(now, 50);
    for (const row of expired) {
      if (row.storage_key) await this.deps.storage.deleteObject(row.storage_key);
      await repository.markExpired(row.id);
    }
    return expired.length;
  }

  private async finishFailed(
    row: SchoolReportExportRow,
    code: string,
    message: string,
    rowCount: number | null = null,
  ): Promise<void> {
    await this.repository().fail(row.id, { code, message, rowCount, at: this.now() });
    await this.deps.audit.record({
      action: 'school-results.export.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'school-report-export', id: row.id },
      tenant: { organizationId: row.organization_id, schoolId: row.school_id },
      metadata: { reportType: row.report_type, format: row.format, code },
    });
  }

  // --- building the report ------------------------------------------------------------------

  private async buildTable(
    row: SchoolReportExportRow,
    now: Date,
  ): Promise<{ table: ReportTable; rowCount: number }> {
    const scope = { organizationId: row.organization_id, schoolId: row.school_id };
    const repository = this.repository();
    const school = await repository.school(scope);
    if (!school) throw new ExportFailure('NOT_FOUND', 'The school was not found.');
    const levels = await repository.levels(scope.organizationId);
    const filters = row.filters;
    const examTitle = async (examId: unknown) => {
      if (typeof examId !== 'string') return null;
      const exam = await repository.exam(scope.organizationId, examId, this.deps.timeZone);
      return exam ? `${exam.title} (${exam.code})` : 'Unknown exam';
    };
    const levelName = (levelId: unknown) =>
      typeof levelId === 'string'
        ? (levels.find((level) => level.id === levelId)?.name ?? 'Unknown level')
        : null;

    const meta: [string, string][] = [
      ['School', school.code ? `${school.name} (${school.code})` : school.name],
    ];
    const exam = await examTitle(filters.examId);
    if (exam) meta.push(['Exam', exam]);
    const level = levelName(filters.examLevelId);
    if (level) meta.push(['Exam level', level]);
    if (typeof filters.grade === 'number') meta.push(['Grade', String(filters.grade)]);
    if (typeof filters.from === 'string' && typeof filters.to === 'string') {
      meta.push(['Exam dates', `${filters.from} to ${filters.to}`]);
    }
    if (typeof filters.resultStatus === 'string') {
      meta.push(['Result status', RESULT_LABELS[filters.resultStatus] ?? filters.resultStatus]);
    }
    if (typeof filters.qualificationStatus === 'string') {
      meta.push([
        'Qualification status',
        QUALIFICATION_LABELS[filters.qualificationStatus] ?? filters.qualificationStatus,
      ]);
    }
    meta.push(['Generated', formatDateTime(now, this.deps.timeZone)]);

    if (row.report_type === 'SECTION_PERFORMANCE') {
      const report = await this.results.sectionPerformance(
        scope,
        filters as unknown as SectionPerformanceQuery,
      );
      return sectionTable(report, meta);
    }

    const limit = EXPORT_MAX_ROWS[row.format];
    const { rows, total } = await this.results.exportRows(
      scope,
      row.report_type,
      filters,
      typeof filters.sort === 'string' ? parseSort(filters.sort) : undefined,
      limit,
    );
    if (total > limit) {
      throw new ExportFailure(
        'TOO_MANY_ROWS',
        `The report has ${String(total)} rows; a ${row.format} export holds at most ${String(limit)}. Narrow the filters and try again.`,
        total,
      );
    }
    meta.push(['Rows', String(total)]);
    const table =
      row.report_type === 'RESULTS' ? resultsTable(rows, meta) : qualifiedTable(rows, meta);
    return { table, rowCount: total };
  }

  toDto(row: SchoolReportExportRow): ExportDto {
    const status: ExportStatus = effectiveExportStatus(row.status, row.expires_at, this.now());
    return {
      id: row.id,
      reportType: row.report_type,
      format: row.format,
      status,
      filters: row.filters,
      rowCount: row.row_count,
      fileName: row.file_name,
      sizeBytes: row.size_bytes,
      requestedAt: row.requested_at.toISOString(),
      completedAt: row.completed_at?.toISOString() ?? null,
      expiresAt: row.expires_at?.toISOString() ?? null,
      error:
        row.status === 'FAILED'
          ? {
              code: row.error_code ?? 'GENERATION_FAILED',
              message: row.error_message ?? 'The report could not be generated.',
            }
          : null,
      downloadAvailable: status === 'COMPLETED',
    };
  }
}

// --- tables ---------------------------------------------------------------------------------------

const score = (row: ResultRowDto): Cell =>
  row.score ? `${String(row.score.marksObtained)} / ${String(row.score.totalMarks)}` : null;

function resultsTable(rows: readonly ResultRowDto[], meta: [string, string][]): ReportTable {
  return {
    title: REPORT_TITLES.RESULTS,
    meta,
    columns: [
      { header: 'Student name', width: 24 },
      { header: 'Student ID', width: 38 },
      { header: 'Grade', width: 7, align: 'right' },
      { header: 'Exam', width: 28 },
      { header: 'Exam level', width: 12 },
      { header: 'Exam date', width: 12 },
      { header: 'Score', width: 12, align: 'right' },
      { header: 'Percentage', width: 11, align: 'right' },
      { header: 'Result status', width: 13 },
      { header: 'Qualification status', width: 18 },
    ],
    rows: rows.map((row) => [
      row.studentName,
      row.studentId,
      row.grade,
      `${row.exam.title} (${row.exam.code})`,
      row.examLevel.name,
      row.examDate,
      score(row),
      row.score?.percentage ?? null,
      RESULT_LABELS[row.resultStatus] ?? row.resultStatus,
      QUALIFICATION_LABELS[row.qualificationStatus] ?? row.qualificationStatus,
    ]),
    emptyMessage: 'No results match these filters.',
  };
}

function qualifiedTable(rows: readonly ResultRowDto[], meta: [string, string][]): ReportTable {
  return {
    title: REPORT_TITLES.QUALIFIED_STUDENTS,
    meta,
    columns: [
      { header: 'Student name', width: 24 },
      { header: 'Student ID', width: 38 },
      { header: 'Grade', width: 7, align: 'right' },
      { header: 'Qualifying exam', width: 28 },
      { header: 'Exam level', width: 12 },
      { header: 'Score', width: 12, align: 'right' },
      { header: 'Percentage', width: 11, align: 'right' },
      { header: 'Qualification status', width: 18 },
      { header: 'Next eligible level', width: 18 },
    ],
    rows: rows.map((row) => [
      row.studentName,
      row.studentId,
      row.grade,
      `${row.exam.title} (${row.exam.code})`,
      row.examLevel.name,
      score(row),
      row.score?.percentage ?? null,
      QUALIFICATION_LABELS[row.qualificationStatus] ?? row.qualificationStatus,
      row.nextEligibleLevel?.name ?? null,
    ]),
    emptyMessage: 'No students match these filters.',
  };
}

function sectionTable(
  report: SectionPerformanceDto,
  meta: [string, string][],
): { table: ReportTable; rowCount: number } {
  const metaWithExam: [string, string][] = meta.some(([label]) => label === 'Exam level')
    ? meta
    : [...meta.slice(0, 2), ['Exam level', report.exam.level.name], ...meta.slice(2)];
  const line = (name: string, item: SectionPerformanceDto['totals']): Cell[] => [
    name,
    item.schoolAverage,
    item.overallAverage,
    item.difference,
    item.schoolStudents,
    item.comparison === 'AVAILABLE' ? item.overallStudents : 'Not enough results',
  ];
  const rows = [
    line('All sections (whole exam)', report.totals),
    ...report.sections.map((section) => line(section.sectionName, section)),
  ];
  return {
    table: {
      title: REPORT_TITLES.SECTION_PERFORMANCE,
      meta: [
        ...metaWithExam,
        ['Scores', 'Average percentage; difference = school − overall (percentage points)'],
      ],
      columns: [
        { header: 'Section', width: 30 },
        { header: 'School average (%)', width: 18, align: 'right' },
        { header: 'Overall average (%)', width: 18, align: 'right' },
        { header: 'Difference', width: 12, align: 'right' },
        { header: 'School students', width: 15, align: 'right' },
        { header: 'Overall students', width: 18, align: 'right' },
      ],
      rows: report.totals.schoolStudents === 0 && report.sections.length === 0 ? [] : rows,
      emptyMessage: 'No published results for this exam.',
    },
    rowCount: report.sections.length,
  };
}

// --- helpers --------------------------------------------------------------------------------------

function stripUndefined(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

function sortText(sort: SortSpec): string {
  return sort.map(({ field, direction }) => `${direction === 'desc' ? '-' : ''}${field}`).join(',');
}

function parseSort(text: string): SortSpec {
  return text.split(',').map((part) => ({
    field: part.replace(/^-/, '') as SortSpec[number]['field'],
    direction: part.startsWith('-') ? 'desc' : 'asc',
  }));
}

function formatDateTime(date: Date, timeZone: string): string {
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)} (${timeZone})`;
}

export type { ExportFormat, ReportType };

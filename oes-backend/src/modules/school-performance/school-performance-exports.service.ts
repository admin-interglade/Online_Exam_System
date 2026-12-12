import { createHash, randomUUID } from 'node:crypto';

import ExcelJS from 'exceljs';
import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import type { Database } from '../../database/schema.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { todayInTimeZone } from '../auth/index.js';
import type { OrganizationScope } from '../organization-dashboard/index.js';

import { SchoolPerformanceRepository } from './school-performance.repository.js';
import {
  CONTENT_TYPES,
  effectiveExportStatus,
  EXPORT_MAX_ATTEMPTS,
  EXPORT_RETENTION_HOURS,
  EXPORT_TITLES,
  exportFileName,
  type ExportFormat,
  type ExportStatus,
  guardCell,
  type Metric,
  METRIC_DEFINITIONS,
  METRIC_LABELS,
  METRICS,
  toCsv,
} from './school-performance.rules.js';
import type {
  ComparisonQuery,
  CreateExportBody,
  ExportDto,
  PerformanceFilters,
  SectionPerformanceQuery,
} from './school-performance.schemas.js';
import { SchoolPerformanceService } from './school-performance.service.js';
import type { SchoolPerformanceExportRow } from './school-performance.tables.js';

export interface SchoolPerformanceExportsDeps {
  readonly db: Kysely<Database>;
  readonly storage: ObjectStorageProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  readonly now?: () => Date;
}

type Cell = string | number | null;

/** A report as rows: built once, written as XLSX or CSV, so both formats hold the same values. */
export interface ReportTable {
  readonly title: string;
  readonly about: readonly (readonly [string, string])[];
  readonly headers: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}

const HOUR_MS = 3_600_000;

const STATUS_LABELS: Readonly<Record<string, string>> = {
  RANKED: 'Ranked',
  INSUFFICIENT_DATA: 'Insufficient data',
  NO_DATA: 'No data',
  NOT_RANKED: 'Not ranked (inactive)',
};

class ExportFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Asynchronous XLSX/CSV exports of the ranking, a comparison or a section heatmap (ADR 0019).
 * The job builds the file from the very service methods the screens call, so the file matches
 * the screen for the same filters. Files live in private object storage, are served only through
 * `download` (organization re-checked) and are deleted after {@link EXPORT_RETENTION_HOURS} h.
 */
export class SchoolPerformanceExportsService {
  private readonly analytics: SchoolPerformanceService;

  constructor(private readonly deps: SchoolPerformanceExportsDeps) {
    this.analytics = new SchoolPerformanceService({
      db: deps.db,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new SchoolPerformanceRepository(this.deps.db);
  }

  /**
   * Validates the filters as the screen would (400/404 now, not a failed job later) and queues
   * the export; the same open request by the same admin is returned instead (`replayed`).
   */
  async create(
    scope: OrganizationScope,
    actorId: string,
    body: CreateExportBody,
  ): Promise<{ export: ExportDto; replayed: boolean }> {
    await this.validate(scope, body);
    const filters = stripUndefined(body.filters);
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
      action: 'school-performance.export.requested',
      outcome: 'success',
      actor: { type: 'user', id: actorId },
      resource: { type: 'school-performance-export', id: row.id },
      tenant: { organizationId: scope.organizationId },
      metadata: { reportType: row.report_type, format: row.format, filters },
    });
    return { export: this.toDto(row), replayed: false };
  }

  private async validate(scope: OrganizationScope, body: CreateExportBody): Promise<void> {
    switch (body.reportType) {
      case 'RANKING':
        await this.analytics.context(scope, body.filters);
        return;
      case 'COMPARISON':
        await this.analytics.requireSchools(scope, body.filters.schoolIds);
        await this.analytics.context(scope, body.filters);
        return;
      case 'HEATMAP':
        await this.analytics.sectionPerformance(scope, body.filters);
        return;
    }
  }

  async list(scope: OrganizationScope): Promise<ExportDto[]> {
    const rows = await this.repository().listExports(scope);
    return rows.map((row) => this.toDto(row));
  }

  async get(scope: OrganizationScope, id: string): Promise<ExportDto> {
    const row = await this.repository().findExport(scope, id);
    if (!row) throw AppError.notFound('export');
    return this.toDto(row);
  }

  /** The finished file: 404 outside the organization, 409 while not ready or after expiry. */
  async download(
    scope: OrganizationScope,
    actorId: string,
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
    if (!stored)
      throw AppError.conflict('This export file is no longer available. Create it again.');
    await this.deps.audit.record({
      action: 'school-performance.export.downloaded',
      outcome: 'success',
      actor: { type: 'user', id: actorId },
      resource: { type: 'school-performance-export', id: row.id },
      tenant: { organizationId: scope.organizationId },
      metadata: { reportType: row.report_type, format: row.format, rowCount: row.row_count },
    });
    return {
      body: stored.body,
      contentType: row.content_type ?? CONTENT_TYPES[row.format],
      fileName: row.file_name ?? exportFileName(row.report_type, row.format, 'report'),
    };
  }

  job(): BackgroundJob {
    return {
      name: 'school-performance-exports',
      runOnce: () => this.runOnce(),
      queue: { name: 'reports', source: 'school_performance_exports' },
    };
  }

  async runOnce(): Promise<boolean> {
    const now = this.now();
    const repository = this.repository();
    const claimed = await repository.claimNext(now);
    if (!claimed) return (await this.purgeExpired(now)) > 0;
    if (claimed.attempts > EXPORT_MAX_ATTEMPTS) {
      await this.finishFailed(claimed, 'GENERATION_FAILED', 'The report could not be generated.');
      return true;
    }
    try {
      const table = await this.buildTable(claimed);
      const body = claimed.format === 'XLSX' ? await renderXlsx(table) : renderCsv(table);
      const key =
        claimed.format === 'XLSX'
          ? generateStorageKey(claimed.organization_id, 'school-performance-exports', 'zip')
          : `${claimed.organization_id}/school-performance-exports/${randomUUID()}.csv`;
      const sha256 = createHash('sha256').update(body).digest('hex');
      await this.deps.storage.putObject({
        key,
        body,
        contentType: CONTENT_TYPES[claimed.format],
        checksumSha256: sha256,
      });
      const completedAt = this.now();
      await repository.complete(claimed.id, {
        rowCount: table.rows.length,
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
        action: 'school-performance.export.completed',
        outcome: 'success',
        actor: { type: 'system' },
        resource: { type: 'school-performance-export', id: claimed.id },
        tenant: { organizationId: claimed.organization_id },
        metadata: {
          reportType: claimed.report_type,
          format: claimed.format,
          rows: table.rows.length,
        },
      });
    } catch (error: unknown) {
      if (error instanceof ExportFailure) {
        await this.finishFailed(claimed, error.code, error.message);
      } else if (error instanceof AppError && error.statusCode < 500) {
        // Filters no longer valid (an exam or school removed since the request).
        await this.finishFailed(claimed, 'INVALID_FILTERS', error.message);
      } else if (claimed.attempts >= EXPORT_MAX_ATTEMPTS) {
        this.deps.logger.error({ err: error, exportId: claimed.id }, 'performance export failed');
        await this.finishFailed(claimed, 'GENERATION_FAILED', 'The report could not be generated.');
      } else {
        this.deps.logger.warn(
          { err: error, exportId: claimed.id },
          'performance export will retry',
        );
        await repository.requeue(claimed.id);
      }
    }
    return true;
  }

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
    row: SchoolPerformanceExportRow,
    code: string,
    message: string,
  ): Promise<void> {
    await this.repository().fail(row.id, { code, message, at: this.now() });
    await this.deps.audit.record({
      action: 'school-performance.export.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'school-performance-export', id: row.id },
      tenant: { organizationId: row.organization_id },
      metadata: { reportType: row.report_type, format: row.format, code },
    });
  }

  // --- building the report ------------------------------------------------------------------

  async buildTable(row: SchoolPerformanceExportRow): Promise<ReportTable> {
    const scope = { organizationId: row.organization_id };
    const about = await this.aboutLines(scope, row.filters);
    switch (row.report_type) {
      case 'RANKING': {
        const filters = row.filters as PerformanceFilters & { metric: Metric };
        const { context, items, rankedSchools } = await this.analytics.rankingLines(scope, filters);
        const metric = filters.metric;
        return {
          title: `${EXPORT_TITLES.RANKING}: ${METRIC_LABELS[metric]}`,
          about: [
            ...about,
            ['Period', `${context.range.from} to ${context.range.to}`],
            ['Ranked by', METRIC_LABELS[metric]],
            ['Ranked schools', String(rankedSchools)],
            ['Participating schools', String(items.length)],
            ...definitions(),
          ],
          headers: [
            'Rank',
            'Ranking status',
            'School code',
            'School',
            METRIC_LABELS[metric],
            'Sample size',
            'Minimum sample',
            'Registered',
            'Appeared',
            'Absent',
            'Participation rate (%)',
            'Results',
            'Passed',
            'Pass percentage (%)',
            'Average score (%)',
            'Qualifiers',
          ],
          rows: items.map((item) => [
            item.rank,
            STATUS_LABELS[item.status] ?? item.status,
            item.school.code,
            item.school.name,
            item.value,
            item.sampleSize,
            item.minimumSample,
            item.figures.registered,
            item.figures.appeared,
            item.figures.absent,
            item.figures.participationRate,
            item.figures.results,
            item.figures.passed,
            item.figures.passRate,
            item.figures.averageScore,
            item.figures.qualifiers,
          ]),
        };
      }
      case 'COMPARISON': {
        const report = await this.analytics.comparison(
          scope,
          row.filters as unknown as ComparisonQuery,
        );
        const sections = report.sections ?? [];
        return {
          title: EXPORT_TITLES.COMPARISON,
          about: [
            ...about,
            ['Period', `${report.filters.period.from} to ${report.filters.period.to}`],
            [
              'Sections',
              report.sections
                ? 'Average section percentage'
                : 'Choose one exam to compare sections',
            ],
            ...definitions(),
          ],
          headers: [
            'School code',
            'School',
            ...METRICS.flatMap((metric) => [
              METRIC_LABELS[metric],
              `Rank: ${METRIC_LABELS[metric]}`,
            ]),
            'Registered',
            'Appeared',
            'Results',
            'Passed',
            ...sections.map((section) => `Section: ${section} (%)`),
          ],
          rows: report.schools.map((school) => [
            school.school.code,
            school.school.name,
            ...METRICS.flatMap((metric): Cell[] => [
              school.ranks[metric].value,
              school.ranks[metric].rank ?? STATUS_LABELS[school.ranks[metric].status] ?? null,
            ]),
            school.figures.registered,
            school.figures.appeared,
            school.figures.results,
            school.figures.passed,
            ...(school.sections?.cells.map((cell) => cell.average) ?? []),
          ]),
        };
      }
      case 'HEATMAP': {
        const report = await this.analytics.sectionPerformance(
          scope,
          row.filters as unknown as SectionPerformanceQuery,
        );
        const cells = (line: {
          whole: { average: number | null; students: number };
          cells: { average: number | null }[];
        }): Cell[] => [
          line.whole.average,
          line.whole.students,
          ...line.cells.map((cell) => cell.average),
        ];
        return {
          title: `${EXPORT_TITLES.HEATMAP}: ${report.exam.title} (${report.exam.code})`,
          about: [
            ...about,
            ['Exam level', report.exam.level.name],
            [
              'Scores',
              'Average section percentage (marks ÷ section total × 100); blank = no results, which is not 0',
            ],
          ],
          headers: [
            'School code',
            'School',
            'Whole exam (%)',
            'Students',
            ...report.sections.map((section) => `${section} (%)`),
          ],
          rows: [
            [null, 'Organization (all schools)', ...cells(report.organization)],
            ...report.schools.map((school) => [
              school.school.code,
              school.school.name,
              ...cells(school),
            ]),
          ],
        };
      }
    }
  }

  /** Report information: generation time and the filters by name. */
  private async aboutLines(
    scope: OrganizationScope,
    filters: Record<string, unknown>,
  ): Promise<[string, string][]> {
    const repository = this.repository();
    const lines: [string, string][] = [
      ['Generated', formatDateTime(this.now(), this.deps.timeZone)],
    ];
    const [categories, levels, schools] = await Promise.all([
      repository.categories(scope),
      repository.levels(scope),
      repository.schools(scope),
    ]);
    if (typeof filters.examId === 'string') {
      const exam = await repository.exam(scope, filters.examId);
      lines.push(['Exam', exam ? `${exam.title} (${exam.code})` : 'Unknown exam']);
    }
    if (typeof filters.examLevelId === 'string') {
      lines.push([
        'Exam level',
        levels.find((l) => l.id === filters.examLevelId)?.name ?? 'Unknown',
      ]);
    }
    if (typeof filters.categoryId === 'string') {
      lines.push([
        'Category',
        categories.find((c) => c.id === filters.categoryId)?.name ?? 'Unknown',
      ]);
    }
    if (Array.isArray(filters.schoolIds)) {
      const names = (filters.schoolIds as string[]).map(
        (id) => schools.find((school) => school.id === id)?.name ?? 'Unknown school',
      );
      lines.push(['Schools', names.join(', ')]);
    }
    lines.push(['Exam cycle', 'Not available (exams are not grouped into cycles)']);
    return lines;
  }

  toDto(row: SchoolPerformanceExportRow): ExportDto {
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

function definitions(): [string, string][] {
  return METRICS.map((metric) => [
    `Definition: ${METRIC_LABELS[metric]}`,
    METRIC_DEFINITIONS[metric],
  ]);
}

const text = (value: Cell): Cell => (typeof value === 'string' ? guardCell(value) : value);

/** Sheet "Report" (title, header, rows) and sheet "About" (generation time, filters, definitions). */
export async function renderXlsx(table: ReportTable): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  const sheet = workbook.addWorksheet('Report');
  sheet.addRow([guardCell(table.title)]).font = { bold: true, size: 14 };
  sheet.addRow([]);
  const header = sheet.addRow(table.headers.map(guardCell));
  header.font = { bold: true };
  for (const values of table.rows) sheet.addRow(values.map((value) => text(value) ?? ''));
  sheet.views = [{ state: 'frozen', ySplit: header.number }];
  table.headers.forEach((_, index) => {
    sheet.getColumn(index + 1).width = index === 1 || index === 3 ? 28 : 16;
  });
  const about = workbook.addWorksheet('About');
  about.addRow(['Report', guardCell(table.title)]);
  for (const [label, value] of table.about) about.addRow([guardCell(label), guardCell(value)]);
  about.getColumn(1).width = 34;
  about.getColumn(2).width = 100;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Report information as leading lines, a blank line, then the header and rows. */
export function renderCsv(table: ReportTable): Buffer {
  return toCsv([
    [table.title],
    ...table.about.map(([label, value]) => [label, value]),
    [],
    table.headers,
    ...table.rows,
  ]);
}

function stripUndefined(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));
}

function formatDateTime(date: Date, timeZone: string): string {
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)} (${timeZone})`;
}

export type { ExportFormat };

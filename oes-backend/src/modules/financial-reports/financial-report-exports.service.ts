import { createHash } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import type { Principal } from '../../common/security/principal.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { render } from './financial-report-renderer.js';
import {
  type ExportRowWithRequester,
  FinancialReportsRepository,
} from './financial-reports.repository.js';
import {
  CONTENT_TYPES,
  effectiveExportStatus,
  EXPORT_MAX_ATTEMPTS,
  EXPORT_RETENTION_DAYS,
  exportFileName,
  type ExportFormat,
} from './financial-reports.rules.js';
import type { CreateExportBody, ExportDto } from './financial-reports.schemas.js';
import {
  FinancialReportsService,
  ReportFailure,
  type ResolvedFilters,
  sortText,
} from './financial-reports.service.js';
import type { FinancialReportExportRow } from './financial-reports.tables.js';

export interface FinancialReportExportsDeps {
  readonly db: Kysely<Database>;
  readonly storage: ObjectStorageProvider;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly timeZone: string;
  readonly now?: () => Date;
}

const DAY_MS = 86_400_000;
const EXTENSIONS: Readonly<Record<ExportFormat, 'xlsx' | 'csv' | 'pdf'>> = {
  XLSX: 'xlsx',
  CSV: 'csv',
  PDF: 'pdf',
};
/** Failures a plain retry cannot fix: the user must change the request. */
const FINAL_FAILURES: ReadonlySet<string> = new Set(['TOO_MANY_ROWS']);

/**
 * Asynchronous financial report exports (ADR 0018). A request validates and resolves the filters
 * (explicit period and currency, so the file matches the preview even if it runs later) and
 * queues a job; the background job builds the document with the same queries as the preview,
 * renders XLSX, CSV or PDF, and keeps the file in private object storage for
 * {@link EXPORT_RETENTION_DAYS} days. Files are only served through {@link download}, which
 * re-checks the organization and the expiry. Every Organization Admin of the organization sees
 * the organization's exports (to confirm).
 */
export class FinancialReportExportsService {
  private readonly reports: FinancialReportsService;

  constructor(private readonly deps: FinancialReportExportsDeps) {
    this.reports = new FinancialReportsService({
      db: deps.db,
      audit: deps.audit,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private repository() {
    return new FinancialReportsRepository(this.deps.db);
  }

  /**
   * Queues an export. A repeated `requestId`, or the same request by the same admin that is
   * still waiting or running, returns that job instead (`replayed`).
   */
  async create(
    principal: Principal,
    body: CreateExportBody,
  ): Promise<{ export: ExportDto; replayed: boolean }> {
    const organizationId = this.reports.organizationOf(principal);
    const repository = this.repository();
    if (body.requestId) {
      const earlier = await repository.findByRequestId(
        organizationId,
        principal.userId,
        body.requestId,
      );
      if (earlier) return { export: this.toDto(earlier), replayed: true };
    }
    const resolved = await this.reports.resolve(organizationId, body.filters);
    const filters: Record<string, unknown> = { ...resolved, sort: sortText(body.sort) };
    const request = {
      organizationId,
      requestedBy: principal.userId,
      reportType: body.reportType,
      format: body.format,
      filters,
    };
    const open = await repository.findOpenDuplicate(request);
    if (open) return { export: this.toDto(open), replayed: true };

    let id: string;
    try {
      id = await repository.insert({ ...request, requestId: body.requestId ?? null });
    } catch (error: unknown) {
      // Two submissions with the same requestId at once: the other one won.
      if (
        body.requestId &&
        uniqueViolationConstraint(error) === 'uq_financial_report_exports_request'
      ) {
        const earlier = await repository.findByRequestId(
          organizationId,
          principal.userId,
          body.requestId,
        );
        if (earlier) return { export: this.toDto(earlier), replayed: true };
      }
      throw error;
    }
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('export');
    await this.deps.audit.record({
      action: 'financial-reports.export.requested',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'financial-report-export', id },
      tenant: { organizationId },
      metadata: {
        reference: row.reference,
        reportType: body.reportType,
        format: body.format,
        filters,
      },
    });
    return { export: this.toDto(row), replayed: false };
  }

  async list(principal: Principal): Promise<ExportDto[]> {
    const organizationId = this.reports.organizationOf(principal);
    const rows = await this.repository().list(organizationId);
    return rows.map((row) => this.toDto(row));
  }

  async get(principal: Principal, id: string): Promise<ExportDto> {
    const organizationId = this.reports.organizationOf(principal);
    const row = await this.repository().find(organizationId, id);
    if (!row) throw AppError.notFound('export');
    return this.toDto(row);
  }

  /** Queues a FAILED export again (same job id and reference; `retryCount` goes up). */
  async retry(principal: Principal, id: string): Promise<ExportDto> {
    const organizationId = this.reports.organizationOf(principal);
    const repository = this.repository();
    const row = await repository.find(organizationId, id);
    if (!row) throw AppError.notFound('export');
    if (row.status !== 'FAILED') {
      throw AppError.conflict('Only a failed export can be retried.');
    }
    if (row.error_code && FINAL_FAILURES.has(row.error_code)) {
      throw AppError.conflict(
        'This export failed because of its filters or format; retrying would fail again. Narrow the filters or choose another format and create a new export.',
      );
    }
    if (!(await repository.retry(organizationId, id))) {
      throw AppError.conflict('Only a failed export can be retried.');
    }
    await this.deps.audit.record({
      action: 'financial-reports.export.retried',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'financial-report-export', id },
      tenant: { organizationId },
      metadata: { reference: row.reference, previousError: row.error_code },
    });
    const updated = await repository.find(organizationId, id);
    if (!updated) throw AppError.notFound('export');
    return this.toDto(updated);
  }

  /**
   * The finished file. 404 outside the organization, 409 `EXPORT_NOT_READY` while queued,
   * processing or failed, 410 `EXPORT_EXPIRED` after the retention period.
   */
  async download(
    principal: Principal,
    id: string,
  ): Promise<{ body: Uint8Array; contentType: string; fileName: string }> {
    const organizationId = this.reports.organizationOf(principal);
    const row = await this.repository().find(organizationId, id);
    if (!row) throw AppError.notFound('export');
    const status = effectiveExportStatus(row.status, row.expires_at, this.now());
    if (status === 'EXPIRED') throw new AppError('EXPORT_EXPIRED');
    if (status !== 'COMPLETED' || !row.storage_key) {
      throw new AppError('EXPORT_NOT_READY', {
        message:
          status === 'FAILED'
            ? 'This export failed, so there is no file to download. Retry it or create a new one.'
            : 'This report is still being generated. Download it once it is completed.',
      });
    }
    const stored = await this.deps.storage.getObject(row.storage_key);
    if (!stored) throw new AppError('EXPORT_EXPIRED');
    await this.deps.audit.record({
      action: 'financial-reports.export.downloaded',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'financial-report-export', id: row.id },
      tenant: { organizationId },
      metadata: {
        reference: row.reference,
        reportType: row.report_type,
        format: row.format,
        rowCount: row.row_count,
      },
    });
    return {
      body: stored.body,
      contentType: row.content_type ?? CONTENT_TYPES[row.format],
      fileName: row.file_name ?? `financial-report-${row.reference}.${EXTENSIONS[row.format]}`,
    };
  }

  // --- the background job -------------------------------------------------------------------

  job(): BackgroundJob {
    return {
      name: 'financial-report-exports',
      runOnce: () => this.runOnce(),
      queue: { name: 'reports', source: 'financial_report_exports' },
    };
  }

  /** Builds one export; with nothing queued, deletes expired files. True when it did work. */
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
      await this.generate(claimed);
    } catch (error: unknown) {
      if (error instanceof ReportFailure) {
        await this.finishFailed(claimed, error.code, error.message, error.rowCount);
      } else if (error instanceof AppError && error.statusCode < 500) {
        // For example a school deleted since the request: the filters no longer apply.
        await this.finishFailed(claimed, 'INVALID_FILTERS', error.message);
      } else if (claimed.attempts >= EXPORT_MAX_ATTEMPTS) {
        this.deps.logger.error({ err: error, exportId: claimed.id }, 'financial export failed');
        await this.finishFailed(claimed, 'GENERATION_FAILED', 'The report could not be generated.');
      } else {
        this.deps.logger.warn({ err: error, exportId: claimed.id }, 'financial export will retry');
        await repository.requeue(claimed.id);
      }
    }
    return true;
  }

  private async generate(row: FinancialReportExportRow): Promise<void> {
    const repository = this.repository();
    const { sort, ...rest } = row.filters as Record<string, unknown> & { sort?: unknown };
    const filters = rest as unknown as ResolvedFilters;
    const { document, rowCount } = await this.reports.buildDocument({
      organizationId: row.organization_id,
      reference: row.reference,
      reportType: row.report_type,
      format: row.format,
      filters,
      sort: typeof sort === 'string' && sort !== '' ? sort : undefined,
      onProgress: (progress) => repository.progress(row.id, progress, this.now()),
    });
    await repository.progress(row.id, 80, this.now());
    const body = await render(document, row.format);
    const sha256 = createHash('sha256').update(body).digest('hex');
    // Server-generated key: never derived from user input.
    const key = `${row.organization_id}/financial-report-exports/${row.id}-${String(row.retry_count)}.${EXTENSIONS[row.format]}`;
    await this.deps.storage.putObject({
      key,
      body,
      contentType: CONTENT_TYPES[row.format],
      checksumSha256: sha256,
    });
    const completedAt = this.now();
    await repository.complete(row.id, {
      rowCount,
      fileName: exportFileName(
        row.report_type,
        row.format,
        { from: filters.from, to: filters.to },
        row.reference,
      ),
      storageKey: key,
      contentType: CONTENT_TYPES[row.format],
      sizeBytes: body.byteLength,
      sha256,
      completedAt,
      expiresAt: new Date(completedAt.getTime() + EXPORT_RETENTION_DAYS * DAY_MS),
    });
    await this.deps.audit.record({
      action: 'financial-reports.export.completed',
      outcome: 'success',
      actor: { type: 'system' },
      resource: { type: 'financial-report-export', id: row.id },
      tenant: { organizationId: row.organization_id },
      metadata: {
        reference: row.reference,
        reportType: row.report_type,
        format: row.format,
        rows: rowCount,
        sizeBytes: body.byteLength,
      },
    });
  }

  /** Deletes files past their expiry and marks their exports EXPIRED. Returns how many. */
  async purgeExpired(now: Date): Promise<number> {
    const repository = this.repository();
    const expired = await repository.expired(now, 50);
    for (const row of expired) {
      if (row.storage_key) await this.deps.storage.deleteObject(row.storage_key);
      await repository.markExpired(row.id, now);
    }
    return expired.length;
  }

  private async finishFailed(
    row: FinancialReportExportRow,
    code: string,
    message: string,
    rowCount: number | null = null,
  ): Promise<void> {
    await this.repository().fail(row.id, { code, message, rowCount, at: this.now() });
    await this.deps.audit.record({
      action: 'financial-reports.export.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'financial-report-export', id: row.id },
      tenant: { organizationId: row.organization_id },
      metadata: { reference: row.reference, reportType: row.report_type, format: row.format, code },
    });
  }

  toDto(row: ExportRowWithRequester): ExportDto {
    const status = effectiveExportStatus(row.status, row.expires_at, this.now());
    const filters = row.filters;
    const from = typeof filters.from === 'string' ? filters.from : '';
    const to = typeof filters.to === 'string' ? filters.to : '';
    return {
      id: row.id,
      reference: row.reference,
      reportType: row.report_type,
      format: row.format,
      status,
      progress: status === 'COMPLETED' || status === 'EXPIRED' ? 100 : row.progress,
      filters,
      period: { from, to },
      requestedBy: { id: row.requested_by, name: row.requester_name },
      requestedAt: row.requested_at.toISOString(),
      startedAt: row.started_at?.toISOString() ?? null,
      completedAt: row.completed_at?.toISOString() ?? null,
      expiresAt: row.expires_at?.toISOString() ?? null,
      rowCount: row.row_count,
      fileName: row.file_name,
      sizeBytes: row.size_bytes,
      retryCount: row.retry_count,
      error:
        row.status === 'FAILED'
          ? {
              code: row.error_code ?? 'GENERATION_FAILED',
              message: row.error_message ?? 'The report could not be generated.',
            }
          : null,
      downloadAvailable: status === 'COMPLETED',
      canRetry: row.status === 'FAILED' && !FINAL_FAILURES.has(row.error_code ?? ''),
    };
  }
}

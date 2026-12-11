import { createHash, randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { PasswordHasher } from '../../common/security/password.js';
import type { Principal } from '../../common/security/principal.js';
import { sanitizeDisplayFileName } from '../../common/security/upload-policy.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Integrations } from '../../integrations/index.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { resolveAgeAsOf, todayInTimeZone } from '../auth/index.js';
import {
  type SchoolScope,
  SchoolStudentsRepository,
  SchoolStudentsService,
} from '../school-students/index.js';
import { StudentCategoriesService } from '../student-categories/index.js';

import { HEADER_BY_FIELD, TEMPLATE_COLUMNS } from './bulk-upload.columns.js';
import {
  CSV_MIME,
  detectFormat,
  ERROR_DETAILS_HEADER,
  extensionFormat,
  type FileFormat,
  FileProblem,
  ORIGINAL_ROW_HEADER,
  parseFile,
  templateCsv,
  templateXlsx,
  toCsv,
  toXlsx,
  XLSX_MIME,
} from './bulk-upload.files.js';
import { identifiersOf, issuesText, validateRows } from './bulk-upload.validation.js';
import {
  BulkUploadsRepository,
  type RowFilter,
  type UploadRow,
  type UploadRowRecord,
} from './bulk-uploads.repository.js';
import type {
  ListRowsQuery,
  ListUploadsQuery,
  REPORT_TYPES,
  UploadDetailDto,
  UploadSummaryDto,
} from './bulk-uploads.schemas.js';

export interface BulkUploadsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly integrations: Pick<Integrations, 'email' | 'sms' | 'storage'>;
  readonly passwordHasher: PasswordHasher;
  readonly config: Pick<AppConfig, 'auth' | 'audit' | 'bulkUploads' | 'publicSite'>;
  readonly logger: Logger;
  readonly now?: () => Date;
}

export type ReportType = (typeof REPORT_TYPES)[number];

export interface DownloadFile {
  readonly body: Buffer;
  readonly contentType: string;
  readonly fileName: string;
}

const FIELDS = TEMPLATE_COLUMNS.map((column) => column.field);
const CONFIRMED: ReadonlySet<string> = new Set([
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'FAILED',
]);
const RETRYABLE_PARENT: ReadonlySet<string> = new Set(['COMPLETED', 'COMPLETED_WITH_ERRORS']);

function fileProblemError(problem: FileProblem): AppError {
  return new AppError('BULK_UPLOAD_INVALID_FILE', {
    message: problem.message,
    details: [
      { field: 'file', issue: problem.code },
      ...problem.columns.map((column) => ({ field: 'file.columns', issue: column })),
    ],
  });
}

/**
 * Bulk student registration for School Admins (ADR 0013): validate and preview an uploaded file,
 * confirm it for background processing, follow the job, download reports, and retry the failed
 * rows with a corrected file. Every call is bounded by the session's school.
 */
export class BulkUploadsService {
  private readonly students: SchoolStudentsService;

  constructor(private readonly deps: BulkUploadsDeps) {
    this.students = new SchoolStudentsService(deps);
  }

  options() {
    const settings = this.deps.config.bulkUploads;
    return {
      maxRows: settings.maxRows,
      maxFileBytes: settings.maxBytes,
      formats: ['XLSX' as const, 'CSV' as const],
      columns: TEMPLATE_COLUMNS.map(({ field, header, required, description, example }) => ({
        field,
        header,
        required,
        description,
        example,
      })),
      confirmWithinHours: settings.confirmWithinHours,
      retentionDays: settings.retentionDays,
      duplicatePolicy: 'SKIP' as const,
    };
  }

  async template(principal: Principal, format: 'xlsx' | 'csv'): Promise<DownloadFile> {
    await this.students.context(principal);
    return format === 'csv'
      ? {
          body: templateCsv(),
          contentType: `${CSV_MIME}; charset=utf-8`,
          fileName: 'student-registration-template.csv',
        }
      : {
          body: await templateXlsx(this.deps.config.bulkUploads.maxRows),
          contentType: XLSX_MIME,
          fileName: 'student-registration-template.xlsx',
        };
  }

  /**
   * Checks the file (type from its bytes, columns, row limit), validates every row like a
   * single registration, stores the original file and the row results, and returns the preview.
   * No student is created here.
   */
  async upload(
    principal: Principal,
    file: { body: Buffer; fileName: string; parentUploadId?: string | undefined },
  ): Promise<UploadDetailDto> {
    const context = await this.students.context(principal);
    const settings = this.deps.config.bulkUploads;
    const fileName = sanitizeDisplayFileName(file.fileName);
    const repository = new BulkUploadsRepository(this.deps.db);

    if (file.parentUploadId) {
      const parent = await repository.find(context, file.parentUploadId);
      if (!parent) throw AppError.notFound('upload');
      if (!RETRYABLE_PARENT.has(parent.status)) {
        throw new AppError('BULK_UPLOAD_STATE', {
          message: 'Only processed uploads can have their failed rows uploaded again.',
        });
      }
    }

    let parsed;
    try {
      if (file.body.byteLength === 0) throw new FileProblem('EMPTY_FILE', 'The file is empty.');
      if (file.body.byteLength > settings.maxBytes) {
        throw new FileProblem(
          'UNSUPPORTED_FORMAT',
          `The file is larger than ${String(Math.floor(settings.maxBytes / 1_048_576))} MB.`,
        );
      }
      const named = extensionFormat(fileName);
      if (!named) {
        throw new FileProblem('UNSUPPORTED_FORMAT', 'Upload an Excel (.xlsx) or CSV (.csv) file.');
      }
      const detected = detectFormat(file.body);
      if (detected === null) {
        throw new FileProblem(
          'UNSUPPORTED_FORMAT',
          'The file is neither an Excel workbook nor a UTF-8 CSV file.',
        );
      }
      if (detected !== named) {
        throw new FileProblem(
          'EXTENSION_MISMATCH',
          `The file name ends in .${named.toLowerCase()} but the file is ${detected === 'XLSX' ? 'an Excel workbook' : 'a CSV file'}.`,
        );
      }
      parsed = await parseFile(file.body, detected, settings.maxRows);
    } catch (error: unknown) {
      if (error instanceof FileProblem) {
        await this.deps.audit.record({
          action: 'bulk-uploads.file.rejected',
          outcome: 'failure',
          actor: { type: 'user', id: principal.userId },
          resource: { type: 'bulk-upload', id: null },
          tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
          metadata: { code: error.code, sizeBytes: file.body.byteLength },
        });
        throw fileProblemError(error);
      }
      throw error;
    }

    const today = todayInTimeZone(this.now());
    const identifiers = identifiersOf(parsed.rows, today);
    const [taken, resolveCategory, asOf] = await Promise.all([
      new SchoolStudentsRepository(this.deps.db).findTaken(identifiers.emails, identifiers.mobiles),
      new StudentCategoriesService().matcher(this.deps.db, context.organizationId),
      resolveAgeAsOf(this.deps.db, context.organizationId, today),
    ]);
    const validated = validateRows(parsed.rows, {
      today,
      asOf,
      takenEmails: taken.emails,
      takenMobiles: taken.mobiles,
      resolveCategory,
    });

    const sha256 = createHash('sha256').update(file.body).digest('hex');
    const extension = parsed.format === 'XLSX' ? 'xlsx' : 'csv';
    const storageKey = `${context.organizationId}/bulk-student-uploads/${randomUUID()}.${extension}`;
    await this.deps.integrations.storage.putObject({
      key: storageKey,
      body: file.body,
      contentType: parsed.format === 'XLSX' ? XLSX_MIME : CSV_MIME,
      checksumSha256: sha256,
    });

    const at = this.now();
    let id: string;
    try {
      id = await withTransaction(this.deps.db, async (trx) => {
        const rows = new BulkUploadsRepository(trx);
        const uploadId = await rows.insertUpload({
          organizationId: context.organizationId,
          schoolId: context.schoolId,
          uploadedBy: principal.userId,
          parentUploadId: file.parentUploadId ?? null,
          fileName,
          fileFormat: parsed.format,
          fileSizeBytes: file.body.byteLength,
          fileSha256: sha256,
          storageKey,
          ignoredColumns: parsed.ignoredColumns,
          summary: validated.summary,
          at,
        });
        await rows.insertRows(uploadId, validated.rows);
        return uploadId;
      });
    } catch (error: unknown) {
      await this.deps.integrations.storage.deleteObject(storageKey);
      throw error;
    }

    await this.deps.audit.record({
      action: 'bulk-uploads.file.uploaded',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'bulk-upload', id },
      tenant: { organizationId: context.organizationId, schoolId: context.schoolId },
      metadata: {
        format: parsed.format,
        sizeBytes: file.body.byteLength,
        ...validated.summary,
        ...(file.parentUploadId ? { parentUploadId: file.parentUploadId } : {}),
      },
    });
    return this.get(principal, id);
  }

  async list(principal: Principal, query: ListUploadsQuery) {
    const scope = await this.scope(principal);
    const repository = new BulkUploadsRepository(this.deps.db);
    const filters = {
      from: query.from,
      to: query.to,
      status: query.status,
      q: query.q || undefined,
    };
    const timeZone = this.deps.config.publicSite.timeZone;
    const [rows, total] = await Promise.all([
      repository.list(scope, filters, timeZone, toLimitOffset(query)),
      repository.count(scope, filters, timeZone),
    ]);
    return { items: rows.map((row) => this.toSummary(row)), page: buildPageMeta(query, total) };
  }

  async get(principal: Principal, id: string): Promise<UploadDetailDto> {
    const scope = await this.scope(principal);
    const repository = new BulkUploadsRepository(this.deps.db);
    const row = await repository.find(scope, id);
    if (!row) throw AppError.notFound('upload');
    const [notifications, retries, sameFile, parent] = await Promise.all([
      repository.notifications(id),
      repository.retries(scope, id),
      repository.sameFile(scope, id, row.file_sha256),
      row.parent_upload_id ? repository.find(scope, row.parent_upload_id) : undefined,
    ]);
    const summary = this.toSummary(row);
    const actions: UploadDetailDto['allowedActions'] = [];
    const confirmBefore = this.confirmBefore(row);
    if (row.status === 'READY') {
      if (row.valid_rows > 0 && confirmBefore > this.now()) actions.push('CONFIRM');
      actions.push('CANCEL');
    }
    if (row.status === 'COMPLETED_WITH_ERRORS' && row.failed_count + row.skipped_count > 0) {
      actions.push('RETRY_FAILED');
    }
    return {
      ...summary,
      ignoredColumns: row.ignored_columns,
      validatedAt: row.validated_at?.toISOString() ?? null,
      confirmedAt: row.confirmed_at?.toISOString() ?? null,
      startedAt: row.started_at?.toISOString() ?? null,
      cancelledAt: row.cancelled_at?.toISOString() ?? null,
      confirmBefore: row.status === 'READY' ? confirmBefore.toISOString() : null,
      duplicatePolicy: 'SKIP',
      errorMessage: row.error_message,
      notifications,
      retries: retries.map((retry) => ({
        id: retry.id,
        reference: retry.reference,
        status: retry.status,
        createdAt: retry.created_at.toISOString(),
      })),
      sameFileAs: sameFile
        ? {
            id: sameFile.id,
            reference: sameFile.reference,
            status: sameFile.status,
            createdAt: sameFile.created_at.toISOString(),
          }
        : null,
      allowedActions: actions,
      parentFailedRows: parent ? parent.failed_count + parent.skipped_count : null,
    };
  }

  async rows(principal: Principal, id: string, query: ListRowsQuery) {
    const scope = await this.scope(principal);
    const repository = new BulkUploadsRepository(this.deps.db);
    if (!(await repository.find(scope, id))) throw AppError.notFound('upload');
    const [rows, total] = await Promise.all([
      repository.rows(id, query.status, toLimitOffset(query)),
      repository.countRows(id, query.status),
    ]);
    return {
      items: rows.map((row) => ({
        rowNumber: row.row_number,
        originalRow: row.data.originalRow ? Number(row.data.originalRow) : null,
        studentName: row.data.name ?? null,
        email: row.data.email ?? null,
        mobile: row.data.mobile ?? null,
        grade: row.data.grade ?? null,
        validationStatus: row.validation_status,
        processingStatus: row.processing_status,
        categoryName: row.category_name,
        studentId: row.student_id,
        issues: row.issues.map((issue) => ({ ...issue })),
      })),
      page: buildPageMeta(query, total),
    };
  }

  /**
   * Confirms a validated upload: valid rows are queued for background registration, invalid
   * rows are reported as failed and duplicates as skipped. Confirming twice queues nothing new.
   */
  async confirm(principal: Principal, id: string) {
    const scope = await this.scope(principal);
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new BulkUploadsRepository(trx);
      const upload = await repository.lock(scope, id);
      if (!upload) throw AppError.notFound('upload');
      if (CONFIRMED.has(upload.status)) return 'already' as const;
      if (upload.status !== 'READY') {
        throw new AppError('BULK_UPLOAD_STATE', {
          message: `This upload is ${upload.status.toLowerCase()} and cannot be confirmed. Upload the file again.`,
        });
      }
      if (upload.validated_at && this.expiry(upload.validated_at) <= now) {
        await repository.setStatus(id, 'EXPIRED', now);
        return 'expired' as const;
      }
      if (upload.valid_rows === 0) {
        throw new AppError('BULK_UPLOAD_STATE', {
          message: 'No row is ready for registration. Correct the file and upload it again.',
        });
      }
      await repository.confirm(id, principal.userId, now);
      return 'confirmed' as const;
    });
    if (outcome === 'expired') {
      throw new AppError('BULK_UPLOAD_STATE', {
        message:
          'This preview has expired. Upload the file again to check it against current data.',
      });
    }
    if (outcome === 'confirmed') {
      await this.deps.audit.record({
        action: 'bulk-uploads.upload.confirmed',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'bulk-upload', id },
        tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
      });
    }
    return { upload: await this.get(principal, id), alreadyConfirmed: outcome === 'already' };
  }

  async cancel(principal: Principal, id: string): Promise<UploadDetailDto> {
    const scope = await this.scope(principal);
    const changed = await withTransaction(this.deps.db, async (trx) => {
      const repository = new BulkUploadsRepository(trx);
      const upload = await repository.lock(scope, id);
      if (!upload) throw AppError.notFound('upload');
      if (upload.status === 'CANCELLED') return false;
      if (upload.status !== 'READY') {
        throw new AppError('BULK_UPLOAD_STATE', {
          message: 'Only an upload waiting for confirmation can be cancelled.',
        });
      }
      await repository.setStatus(id, 'CANCELLED', this.now());
      return true;
    });
    if (changed) {
      await this.deps.audit.record({
        action: 'bulk-uploads.upload.cancelled',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'bulk-upload', id },
        tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
      });
    }
    return this.get(principal, id);
  }

  /**
   * Row-level reports, generated from the stored results:
   * - `validation-errors`: rows that failed validation or are duplicates, with the reasons;
   * - `results`: every row with its processing outcome (after confirmation);
   * - `failed-rows`: only the rows still to fix, in the template's columns plus "Original Row"
   *   and "Error Details", ready to correct and upload again.
   */
  async report(
    principal: Principal,
    id: string,
    type: ReportType,
    format: 'xlsx' | 'csv',
  ): Promise<DownloadFile> {
    const scope = await this.scope(principal);
    const repository = new BulkUploadsRepository(this.deps.db);
    const upload = await repository.find(scope, id);
    if (!upload) throw AppError.notFound('upload');
    if (!this.reportsFor(upload).includes(type)) {
      throw new AppError('BULK_UPLOAD_STATE', {
        message: 'This report is not available for this upload (there are no matching rows yet).',
      });
    }
    const confirmed = upload.confirmed_at !== null;
    const filter: readonly RowFilter[] | undefined =
      type === 'results'
        ? undefined
        : type === 'validation-errors'
          ? ['INVALID', 'DUPLICATE', 'REVIEW']
          : confirmed
            ? ['FAILED', 'SKIPPED']
            : ['INVALID', 'DUPLICATE'];
    const rows = await repository.rows(id, filter, null);
    const values = (row: UploadRowRecord) => FIELDS.map((field) => row.data[field] ?? '');

    let headers: string[];
    let lines: string[][];
    if (type === 'failed-rows') {
      headers = [
        ...FIELDS.map((field) => HEADER_BY_FIELD[field]),
        ORIGINAL_ROW_HEADER,
        ERROR_DETAILS_HEADER,
      ];
      lines = rows.map((row) => [...values(row), String(row.row_number), issuesText(row.issues)]);
    } else {
      const statusHeader = type === 'results' ? 'Processing Status' : 'Validation Status';
      headers = [
        'Row Number',
        ...FIELDS.map((field) => HEADER_BY_FIELD[field]),
        statusHeader,
        'Category',
        ERROR_DETAILS_HEADER,
      ];
      lines = rows.map((row) => [
        String(row.row_number),
        ...values(row),
        type === 'results' ? (row.processing_status ?? 'NOT_CONFIRMED') : row.validation_status,
        row.category_name ?? '',
        issuesText(row.issues),
      ]);
    }

    await this.deps.audit.record({
      action: 'bulk-uploads.report.downloaded',
      outcome: 'success',
      actor: { type: 'user', id: principal.userId },
      resource: { type: 'bulk-upload', id },
      tenant: { organizationId: scope.organizationId, schoolId: scope.schoolId },
      metadata: { type, format, rows: lines.length },
    });
    const baseName = `${upload.reference}-${type}`;
    if (format === 'csv') {
      return {
        body: toCsv([headers, ...lines]),
        contentType: `${CSV_MIME}; charset=utf-8`,
        fileName: `${baseName}.csv`,
      };
    }
    const info = [
      ['Upload', upload.reference],
      ['File', upload.file_name],
      ['Uploaded at', upload.created_at.toISOString()],
      ['Status', upload.status],
      ['Generated at', this.now().toISOString()],
    ];
    return {
      body: await toXlsx([
        { name: type === 'failed-rows' ? 'Students' : 'Rows', headers, rows: lines },
        { name: 'About', headers: ['Item', 'Value'], rows: info },
      ]),
      contentType: XLSX_MIME,
      fileName: `${baseName}.xlsx`,
    };
  }

  // --- mapping --------------------------------------------------------------------------------

  private reportsFor(row: UploadRow): ReportType[] {
    const reports: ReportType[] = [];
    if (row.invalid_rows + row.duplicate_rows + row.review_rows > 0)
      reports.push('validation-errors');
    if (row.confirmed_at !== null) reports.push('results');
    const outstanding =
      row.confirmed_at === null
        ? row.invalid_rows + row.duplicate_rows
        : row.failed_count + row.skipped_count;
    if (outstanding > 0) reports.push('failed-rows');
    return reports;
  }

  toSummary(row: UploadRow): UploadSummaryDto {
    return {
      id: row.id,
      reference: row.reference,
      fileName: row.file_name,
      fileFormat: row.file_format,
      fileSizeBytes: row.file_size_bytes,
      status: row.status,
      uploadedBy: { id: row.uploaded_by, name: row.uploaded_by_name },
      uploadedAt: row.created_at.toISOString(),
      completedAt: row.completed_at?.toISOString() ?? null,
      totalRows: row.total_rows,
      validRows: row.valid_rows,
      invalidRows: row.invalid_rows,
      duplicateRows: row.duplicate_rows,
      reviewRows: row.review_rows,
      createdCount: row.created_count,
      failedCount: row.failed_count,
      skippedCount: row.skipped_count,
      pendingCount: row.pending_count,
      parent:
        row.parent_upload_id && row.parent_reference && row.parent_status && row.parent_created_at
          ? {
              id: row.parent_upload_id,
              reference: row.parent_reference,
              status: row.parent_status,
              createdAt: row.parent_created_at.toISOString(),
            }
          : null,
      reports: this.reportsFor(row),
    };
  }

  private confirmBefore(row: UploadRow): Date {
    return this.expiry(row.validated_at ?? row.created_at);
  }

  private expiry(validatedAt: Date): Date {
    return new Date(
      validatedAt.getTime() + this.deps.config.bulkUploads.confirmWithinHours * 3_600_000,
    );
  }

  private async scope(principal: Principal): Promise<SchoolScope> {
    const context = await this.students.context(principal);
    return { organizationId: context.organizationId, schoolId: context.schoolId };
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }
}

export type { FileFormat };

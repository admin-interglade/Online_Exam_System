import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';
import type { SchoolScope } from '../school-students/index.js';

import type { RowIssue, ValidatedRow } from './bulk-upload.validation.js';
import type { ProcessingStatus, UploadStatus } from './bulk-uploads.tables.js';

/**
 * Data access for bulk student uploads (ADR 0013). Every School Admin query is bounded by the
 * organization AND school; another school's upload is simply not found. The worker's queries
 * (claim, process, housekeeping) run on the job id it claimed.
 */

export interface UploadRow {
  id: string;
  reference: string;
  organization_id: string;
  school_id: string;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  parent_upload_id: string | null;
  parent_reference: string | null;
  parent_status: UploadStatus | null;
  parent_created_at: Date | null;
  file_name: string;
  file_format: 'XLSX' | 'CSV';
  file_size_bytes: number;
  file_sha256: string;
  storage_key: string | null;
  status: UploadStatus;
  ignored_columns: string[];
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  review_rows: number;
  created_count: number;
  failed_count: number;
  skipped_count: number;
  pending_count: number;
  validated_at: Date | null;
  confirmed_at: Date | null;
  confirmed_by: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  attempts: number;
  error_message: string | null;
  created_at: Date;
}

const UPLOAD_SELECT = sql`
  b.id, b.reference, b.organization_id, b.school_id, b.uploaded_by,
  coalesce(u.display_name, u.email) as uploaded_by_name, b.parent_upload_id,
  p.reference as parent_reference, p.status as parent_status, p.created_at as parent_created_at,
  b.file_name, b.file_format, b.file_size_bytes, b.file_sha256, b.storage_key, b.status,
  b.ignored_columns, b.total_rows, b.valid_rows, b.invalid_rows, b.duplicate_rows, b.review_rows,
  b.created_count, b.failed_count, b.skipped_count,
  (select count(*) from bulk_student_upload_rows r
    where r.upload_id = b.id and r.processing_status = 'PENDING')::int as pending_count,
  b.validated_at, b.confirmed_at, b.confirmed_by, b.started_at, b.completed_at, b.cancelled_at,
  b.attempts, b.error_message, b.created_at
`;

const UPLOAD_FROM = sql`
  from bulk_student_uploads b
  left join users u on u.id = b.uploaded_by
  left join bulk_student_uploads p on p.id = b.parent_upload_id
`;

export interface UploadFilters {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly status?: UploadStatus | undefined;
  readonly q?: string | undefined;
}

const like = (term: string) => `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

function uploadWhere(scope: SchoolScope, filters: UploadFilters, timeZone: string) {
  const parts: RawBuilder<unknown>[] = [
    sql`b.organization_id = ${scope.organizationId}`,
    sql`b.school_id = ${scope.schoolId}`,
  ];
  if (filters.from) {
    parts.push(sql`(b.created_at at time zone ${timeZone})::date >= ${filters.from}::date`);
  }
  if (filters.to) {
    parts.push(sql`(b.created_at at time zone ${timeZone})::date <= ${filters.to}::date`);
  }
  if (filters.status) parts.push(sql`b.status = ${filters.status}`);
  if (filters.q) {
    const term = like(filters.q.toLowerCase());
    parts.push(sql`(lower(b.file_name) like ${term} or lower(b.reference) like ${term})`);
  }
  return sql.join(parts, sql` and `);
}

export type RowFilter =
  'VALID' | 'INVALID' | 'DUPLICATE' | 'REVIEW' | 'PENDING' | 'CREATED' | 'FAILED' | 'SKIPPED';

function rowWhere(uploadId: string, filter: RowFilter | readonly RowFilter[] | undefined) {
  const parts: RawBuilder<unknown>[] = [sql`r.upload_id = ${uploadId}`];
  const filters = filter === undefined ? [] : Array.isArray(filter) ? filter : [filter];
  const each = (item: RowFilter): RawBuilder<unknown> => {
    switch (item) {
      case 'VALID':
      case 'INVALID':
      case 'DUPLICATE':
        return sql`r.validation_status = ${item}`;
      case 'REVIEW':
        return sql`r.validation_status = 'VALID' and r.issues @> '[{"severity":"WARNING"}]'::jsonb`;
      default:
        return sql`r.processing_status = ${item}`;
    }
  };
  if (filters.length > 0) parts.push(sql`(${sql.join(filters.map(each), sql` or `)})`);
  return sql.join(parts, sql` and `);
}

export interface UploadRowRecord {
  row_number: number;
  data: Record<string, string>;
  validation_status: 'VALID' | 'INVALID' | 'DUPLICATE';
  issues: RowIssue[];
  category_name: string | null;
  processing_status: ProcessingStatus | null;
  student_id: string | null;
}

export class BulkUploadsRepository {
  constructor(private readonly db: DbExecutor) {}

  async insertUpload(values: {
    organizationId: string;
    schoolId: string;
    uploadedBy: string;
    parentUploadId: string | null;
    fileName: string;
    fileFormat: 'XLSX' | 'CSV';
    fileSizeBytes: number;
    fileSha256: string;
    storageKey: string;
    ignoredColumns: readonly string[];
    summary: {
      totalRows: number;
      validRows: number;
      invalidRows: number;
      duplicateRows: number;
      reviewRows: number;
    };
    at: Date;
  }): Promise<string> {
    const row = await this.db
      .insertInto('bulk_student_uploads')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        uploaded_by: values.uploadedBy,
        parent_upload_id: values.parentUploadId,
        file_name: values.fileName,
        file_format: values.fileFormat,
        file_size_bytes: values.fileSizeBytes,
        file_sha256: values.fileSha256,
        storage_key: values.storageKey,
        status: 'READY',
        ignored_columns: [...values.ignoredColumns],
        total_rows: values.summary.totalRows,
        valid_rows: values.summary.validRows,
        invalid_rows: values.summary.invalidRows,
        duplicate_rows: values.summary.duplicateRows,
        review_rows: values.summary.reviewRows,
        validated_at: values.at,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async insertRows(uploadId: string, rows: readonly ValidatedRow[]): Promise<void> {
    const CHUNK = 500;
    for (let start = 0; start < rows.length; start += CHUNK) {
      await this.db
        .insertInto('bulk_student_upload_rows')
        .values(
          rows.slice(start, start + CHUNK).map((row) => ({
            upload_id: uploadId,
            row_number: row.rowNumber,
            data: JSON.stringify({
              ...row.values,
              ...(row.originalRow === null ? {} : { originalRow: String(row.originalRow) }),
            }),
            validation_status: row.status,
            issues: JSON.stringify(row.issues),
            category_name: row.categoryName,
            processing_status: null,
          })),
        )
        .execute();
    }
  }

  async list(
    scope: SchoolScope,
    filters: UploadFilters,
    timeZone: string,
    page: { limit: number; offset: number },
  ): Promise<UploadRow[]> {
    const result = await sql<UploadRow>`
      select ${UPLOAD_SELECT} ${UPLOAD_FROM}
      where ${uploadWhere(scope, filters, timeZone)}
      order by b.created_at desc, b.id
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return result.rows;
  }

  async count(scope: SchoolScope, filters: UploadFilters, timeZone: string): Promise<number> {
    const result = await sql<{ total: string }>`
      select count(*) as total from bulk_student_uploads b
      where ${uploadWhere(scope, filters, timeZone)}
    `.execute(this.db);
    return Number(result.rows[0]?.total ?? 0);
  }

  async find(scope: SchoolScope, id: string): Promise<UploadRow | undefined> {
    const result = await sql<UploadRow>`
      select ${UPLOAD_SELECT} ${UPLOAD_FROM}
      where ${uploadWhere(scope, {}, 'UTC')} and b.id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  async findById(id: string): Promise<UploadRow | undefined> {
    const result = await sql<UploadRow>`
      select ${UPLOAD_SELECT} ${UPLOAD_FROM} where b.id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Locks the upload row if it belongs to the school. */
  async lock(scope: SchoolScope, id: string) {
    return this.db
      .selectFrom('bulk_student_uploads')
      .select(['id', 'status', 'validated_at', 'valid_rows'])
      .where('id', '=', id)
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .forUpdate()
      .executeTakeFirst();
  }

  async notifications(uploadId: string) {
    const result = await sql<{ sent: number; failed: number; pending: number }>`
      select
        count(*) filter (where activation_send_count > 0
          and (activation_email_status = 'SENT' or activation_sms_status = 'SENT'))::int as sent,
        count(*) filter (where activation_send_count > 0
          and activation_email_status <> 'SENT' and activation_sms_status <> 'SENT')::int as failed,
        count(*) filter (where activation_send_count = 0)::int as pending
      from school_student_registrations where bulk_upload_id = ${uploadId}
    `.execute(this.db);
    return result.rows[0] ?? { sent: 0, failed: 0, pending: 0 };
  }

  async retries(scope: SchoolScope, uploadId: string) {
    return this.db
      .selectFrom('bulk_student_uploads')
      .select(['id', 'reference', 'status', 'created_at'])
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .where('parent_upload_id', '=', uploadId)
      .orderBy('created_at')
      .execute();
  }

  /** The most recent other upload of the same file bytes at this school. */
  async sameFile(scope: SchoolScope, uploadId: string, sha256: string) {
    return this.db
      .selectFrom('bulk_student_uploads')
      .select(['id', 'reference', 'status', 'created_at'])
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .where('file_sha256', '=', sha256)
      .where('id', '<>', uploadId)
      .where('status', 'not in', ['CANCELLED', 'EXPIRED'])
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  async rows(
    uploadId: string,
    filter: RowFilter | readonly RowFilter[] | undefined,
    page: { limit: number; offset: number } | null,
  ): Promise<UploadRowRecord[]> {
    const result = await sql<UploadRowRecord>`
      select r.row_number, r.data, r.validation_status, r.issues, r.category_name,
        r.processing_status, r.student_id
      from bulk_student_upload_rows r
      where ${rowWhere(uploadId, filter)}
      order by r.row_number
      ${page ? sql`limit ${page.limit} offset ${page.offset}` : sql``}
    `.execute(this.db);
    return result.rows;
  }

  async countRows(uploadId: string, filter: RowFilter | undefined): Promise<number> {
    const result = await sql<{ total: string }>`
      select count(*) as total from bulk_student_upload_rows r where ${rowWhere(uploadId, filter)}
    `.execute(this.db);
    return Number(result.rows[0]?.total ?? 0);
  }

  /** Confirmation: valid rows wait for the worker; invalid rows fail; duplicates are skipped. */
  async confirm(uploadId: string, actorId: string, at: Date): Promise<void> {
    await sql`
      update bulk_student_upload_rows set
        processing_status = case validation_status
          when 'VALID' then 'PENDING' when 'INVALID' then 'FAILED' else 'SKIPPED' end,
        processed_at = case when validation_status = 'VALID' then null else ${at}::timestamptz end
      where upload_id = ${uploadId}
    `.execute(this.db);
    await this.db
      .updateTable('bulk_student_uploads')
      .set((eb) => ({
        status: 'QUEUED',
        confirmed_at: at,
        confirmed_by: actorId,
        failed_count: eb.ref('invalid_rows'),
        skipped_count: eb.ref('duplicate_rows'),
      }))
      .where('id', '=', uploadId)
      .execute();
  }

  async setStatus(uploadId: string, status: UploadStatus, at: Date): Promise<void> {
    await this.db
      .updateTable('bulk_student_uploads')
      .set({
        status,
        ...(status === 'CANCELLED' ? { cancelled_at: at } : {}),
      })
      .where('id', '=', uploadId)
      .execute();
  }

  // --- worker -----------------------------------------------------------------------------------

  /**
   * Claims the oldest confirmed upload (or one whose worker stopped responding), marking it
   * PROCESSING. Concurrent workers skip each other's rows.
   */
  async claimNext(staleAfterMinutes: number) {
    const result = await sql<{
      id: string;
      organization_id: string;
      school_id: string;
      uploaded_by: string | null;
      confirmed_by: string | null;
      attempts: number;
    }>`
      update bulk_student_uploads set status = 'PROCESSING', locked_at = now(),
        started_at = coalesce(started_at, now()), attempts = attempts + 1
      where id = (
        select id from bulk_student_uploads
        where status = 'QUEUED'
          or (status = 'PROCESSING'
            and locked_at < now() - make_interval(mins => ${staleAfterMinutes}))
        order by confirmed_at, id
        limit 1
        for update skip locked
      )
      returning id, organization_id, school_id, uploaded_by, confirmed_by, attempts
    `.execute(this.db);
    return result.rows[0];
  }

  async heartbeat(uploadId: string): Promise<void> {
    await sql`update bulk_student_uploads set locked_at = now() where id = ${uploadId}`.execute(
      this.db,
    );
  }

  async pendingRows(uploadId: string, limit: number): Promise<UploadRowRecord[]> {
    return this.rows(uploadId, 'PENDING', { limit, offset: 0 });
  }

  async markRow(
    uploadId: string,
    rowNumber: number,
    values: {
      status: ProcessingStatus;
      studentId?: string | null;
      issues?: readonly RowIssue[];
      at: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('bulk_student_upload_rows')
      .set({
        processing_status: values.status,
        processed_at: values.at,
        ...(values.studentId === undefined ? {} : { student_id: values.studentId }),
        ...(values.issues === undefined ? {} : { issues: JSON.stringify(values.issues) }),
      })
      .where('upload_id', '=', uploadId)
      .where('row_number', '=', rowNumber)
      .execute();
  }

  /** The student a previous run already created from this row (crash recovery). */
  async studentFromRow(uploadId: string, rowNumber: number): Promise<string | undefined> {
    const row = await this.db
      .selectFrom('school_student_registrations')
      .select('student_id')
      .where('bulk_upload_id', '=', uploadId)
      .where('bulk_upload_row', '=', rowNumber)
      .executeTakeFirst();
    return row?.student_id;
  }

  async refreshCounts(uploadId: string): Promise<void> {
    await sql`
      update bulk_student_uploads b set
        created_count = c.created, failed_count = c.failed, skipped_count = c.skipped,
        locked_at = now()
      from (
        select
          count(*) filter (where processing_status = 'CREATED')::int as created,
          count(*) filter (where processing_status = 'FAILED')::int as failed,
          count(*) filter (where processing_status = 'SKIPPED')::int as skipped
        from bulk_student_upload_rows where upload_id = ${uploadId}
      ) c
      where b.id = ${uploadId}
    `.execute(this.db);
  }

  async finish(
    uploadId: string,
    status: Extract<UploadStatus, 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED'>,
    values: { at: Date; errorMessage?: string | null },
  ): Promise<void> {
    await this.db
      .updateTable('bulk_student_uploads')
      .set({
        status,
        completed_at: values.at,
        locked_at: null,
        error_message: values.errorMessage ?? null,
      })
      .where('id', '=', uploadId)
      .execute();
  }

  /** Created students of the upload whose activation message has not been sent yet. */
  async unsentActivations(uploadId: string, limit: number) {
    const result = await sql<{
      student_id: string;
      full_name: string;
      email: string;
      mobile: string;
    }>`
      select ssr.student_id, sp.full_name, u.email, u.mobile
      from school_student_registrations ssr
      join student_profiles sp on sp.user_id = ssr.student_id
      join users u on u.id = ssr.student_id
      join account_invitations inv on inv.user_id = ssr.student_id
      where ssr.bulk_upload_id = ${uploadId} and ssr.activation_send_count = 0
        and inv.status <> 'ACCEPTED'
      order by ssr.bulk_upload_row
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  async rotateInvitation(studentId: string, values: { tokenHash: string; expiresAt: Date }) {
    await this.db
      .updateTable('account_invitations')
      .set({ token_hash: values.tokenHash, expires_at: values.expiresAt, status: 'PENDING' })
      .where('user_id', '=', studentId)
      .where('status', '<>', 'ACCEPTED')
      .execute();
  }

  async schoolName(organizationId: string, schoolId: string) {
    const result = await sql<{ name: string; is_active: boolean }>`
      select name, is_active from schools
      where id = ${schoolId} and organization_id = ${organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- housekeeping -------------------------------------------------------------------------------

  /** READY uploads nobody confirmed in time. */
  async expireUnconfirmed(before: Date): Promise<number> {
    const result = await this.db
      .updateTable('bulk_student_uploads')
      .set({ status: 'EXPIRED' })
      .where('status', '=', 'READY')
      .where('validated_at', '<', before)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  /** Original files past the retention period (their rows and results stay). */
  async filesToPurge(before: Date, limit: number) {
    return this.db
      .selectFrom('bulk_student_uploads')
      .select(['id', 'storage_key'])
      .where('storage_key', 'is not', null)
      .where('created_at', '<', before)
      .where('status', 'not in', ['QUEUED', 'PROCESSING'])
      .limit(limit)
      .execute();
  }

  async markPurged(id: string, at: Date): Promise<void> {
    await this.db
      .updateTable('bulk_student_uploads')
      .set({ storage_key: null, file_purged_at: at })
      .where('id', '=', id)
      .execute();
  }
}

import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import {
  EXPORT_LIST_LIMIT,
  EXPORT_LOCK_TIMEOUT_MINUTES,
  type ExportFormat,
  type ReportType,
} from './financial-reports.rules.js';
import type { FinancialReportExportRow } from './financial-reports.tables.js';

export interface ExportRowWithRequester extends FinancialReportExportRow {
  requester_name: string | null;
}

/**
 * Data access of financial reports (ADR 0018): the export job table this module owns, plus the
 * school list with codes (plain SQL: `schools` belongs to another module). Payment figures come
 * from the revenue module's repository, never from queries of their own.
 */
export class FinancialReportsRepository {
  constructor(private readonly db: DbExecutor) {}

  async schools(organizationId: string) {
    const result = await sql<{ id: string; code: string; name: string; is_active: boolean }>`
      select id, code, name, is_active from schools where organization_id = ${organizationId}
      order by name, id
    `.execute(this.db);
    return result.rows;
  }

  private withRequester() {
    return this.db
      .selectFrom('financial_report_exports as e')
      .leftJoin('users as u', 'u.id', 'e.requested_by')
      .selectAll('e')
      .select(sql<string | null>`coalesce(u.display_name, u.email)`.as('requester_name'));
  }

  find(organizationId: string, id: string): Promise<ExportRowWithRequester | undefined> {
    return this.withRequester()
      .where('e.organization_id', '=', organizationId)
      .where('e.id', '=', id)
      .executeTakeFirst();
  }

  list(organizationId: string): Promise<ExportRowWithRequester[]> {
    return this.withRequester()
      .where('e.organization_id', '=', organizationId)
      .orderBy('e.requested_at', 'desc')
      .orderBy('e.id', 'desc')
      .limit(EXPORT_LIST_LIMIT)
      .execute();
  }

  findByRequestId(organizationId: string, requestedBy: string, requestId: string) {
    return this.withRequester()
      .where('e.organization_id', '=', organizationId)
      .where('e.requested_by', '=', requestedBy)
      .where('e.request_id', '=', requestId)
      .executeTakeFirst();
  }

  /** The same request by the same admin that is still waiting or running. */
  findOpenDuplicate(values: {
    organizationId: string;
    requestedBy: string;
    reportType: ReportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }) {
    return this.withRequester()
      .where('e.organization_id', '=', values.organizationId)
      .where('e.requested_by', '=', values.requestedBy)
      .where('e.report_type', '=', values.reportType)
      .where('e.format', '=', values.format)
      .where('e.status', 'in', ['QUEUED', 'PROCESSING'])
      .where(sql<boolean>`e.filters = ${JSON.stringify(values.filters)}::jsonb`)
      .orderBy('e.requested_at', 'desc')
      .executeTakeFirst();
  }

  async insert(values: {
    organizationId: string;
    requestedBy: string;
    requestId: string | null;
    reportType: ReportType;
    format: ExportFormat;
    filters: Record<string, unknown>;
  }): Promise<string> {
    const row = await this.db
      .insertInto('financial_report_exports')
      .values({
        organization_id: values.organizationId,
        requested_by: values.requestedBy,
        request_id: values.requestId,
        report_type: values.reportType,
        format: values.format,
        filters: JSON.stringify(values.filters),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** Takes the oldest waiting job, or one whose worker stopped answering. */
  async claimNext(now: Date): Promise<FinancialReportExportRow | undefined> {
    const staleBefore = new Date(now.getTime() - EXPORT_LOCK_TIMEOUT_MINUTES * 60_000);
    const { rows } = await sql<FinancialReportExportRow>`
      update financial_report_exports
      set status = 'PROCESSING', attempts = attempts + 1, locked_at = ${now}, progress = 5,
        started_at = coalesce(started_at, ${now})
      where id = (
        select id from financial_report_exports
        where status = 'QUEUED' or (status = 'PROCESSING' and locked_at < ${staleBefore})
        order by requested_at, id
        for update skip locked
        limit 1
      )
      returning *
    `.execute(this.db);
    return rows[0];
  }

  /** Progress and heartbeat while a job runs. */
  async progress(id: string, progress: number, now: Date): Promise<void> {
    await this.db
      .updateTable('financial_report_exports')
      .set({ progress, locked_at: now })
      .where('id', '=', id)
      .where('status', '=', 'PROCESSING')
      .execute();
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
      .updateTable('financial_report_exports')
      .set({
        status: 'COMPLETED',
        progress: 100,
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
      .updateTable('financial_report_exports')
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
      .updateTable('financial_report_exports')
      .set({ status: 'QUEUED', locked_at: null, progress: 0 })
      .where('id', '=', id)
      .execute();
  }

  /** A FAILED job queued again by its organization's admin. False when it is not FAILED. */
  async retry(organizationId: string, id: string): Promise<boolean> {
    const result = await this.db
      .updateTable('financial_report_exports')
      .set((eb) => ({
        status: 'QUEUED',
        attempts: 0,
        progress: 0,
        retry_count: eb('retry_count', '+', 1),
        error_code: null,
        error_message: null,
        row_count: null,
        started_at: null,
        completed_at: null,
        locked_at: null,
      }))
      .where('organization_id', '=', organizationId)
      .where('id', '=', id)
      .where('status', '=', 'FAILED')
      .executeTakeFirst();
    return Number(result.numUpdatedRows) > 0;
  }

  /** COMPLETED exports past their expiry whose file has not been deleted yet. */
  expired(now: Date, limit: number) {
    return this.db
      .selectFrom('financial_report_exports')
      .select(['id', 'organization_id', 'storage_key'])
      .where('status', '=', 'COMPLETED')
      .where('expires_at', '<=', now)
      .orderBy('expires_at')
      .limit(limit)
      .execute();
  }

  async markExpired(id: string, now: Date): Promise<void> {
    await this.db
      .updateTable('financial_report_exports')
      .set({ status: 'EXPIRED', storage_key: null, file_purged_at: now })
      .where('id', '=', id)
      .where('status', '=', 'COMPLETED')
      .execute();
  }
}

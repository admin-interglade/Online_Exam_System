import type { BackgroundJob } from '../../common/jobs/polling-worker.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import { withTransaction } from '../../database/transaction.js';
import { readAgeCutoffDate, todayInTimeZone } from '../auth/index.js';
import {
  checkStudentFields,
  type CreatedStudent,
  DUPLICATE_MESSAGES,
  type SchoolContext,
  SchoolStudentRegistrar,
} from '../school-students/index.js';

import { type RowIssue, toFieldInput } from './bulk-upload.validation.js';
import { BulkUploadsRepository, type UploadRowRecord } from './bulk-uploads.repository.js';
import type { BulkUploadsDeps } from './bulk-uploads.service.js';

export interface ProcessorOptions {
  /** Rows read per batch; counts and the worker heartbeat are updated after each batch. */
  readonly batchSize: number;
  /** A PROCESSING upload whose heartbeat is older than this is taken over by another worker. */
  readonly staleAfterMinutes: number;
  /** Processing runs (claims) before an upload is marked FAILED. */
  readonly maxAttempts: number;
  /** Minimum gap between housekeeping passes (expiry, file retention). */
  readonly housekeepingEveryMs: number;
}

const DEFAULTS: ProcessorOptions = {
  batchSize: 50,
  staleAfterMinutes: 10,
  maxAttempts: 3,
  housekeepingEveryMs: 600_000,
};

const PROCESSING_ERROR: RowIssue = {
  field: 'row',
  code: 'PROCESSING_ERROR',
  message: 'This row could not be registered because of a system error. Upload it again later.',
  severity: 'ERROR',
};

/**
 * Background registration of confirmed bulk uploads (ADR 0013). Each PENDING row is registered
 * in its own transaction that also marks the row CREATED, so valid rows commit even when others
 * fail, and a crash or retry never registers a row twice (the registration also carries a unique
 * upload-row index). Activation messages are sent after each student is committed and tracked
 * apart from creation; any left unsent by a crash are sent with a fresh link on the next run.
 */
export class BulkUploadProcessor implements BackgroundJob {
  readonly name = 'bulk-student-uploads';
  readonly queue = { name: 'bulk.uploads', source: 'bulk_student_uploads' } as const;
  private readonly registrar: SchoolStudentRegistrar;
  private readonly options: ProcessorOptions;
  private lastHousekeeping = 0;

  constructor(
    private readonly deps: BulkUploadsDeps,
    options: Partial<ProcessorOptions> = {},
  ) {
    this.registrar = new SchoolStudentRegistrar(deps);
    this.options = { ...DEFAULTS, ...options };
  }

  async runOnce(): Promise<boolean> {
    await this.housekeeping();
    const job = await new BulkUploadsRepository(this.deps.db).claimNext(
      this.options.staleAfterMinutes,
    );
    if (!job) return false;
    try {
      if (job.attempts > this.options.maxAttempts) {
        await this.fail(job.id, 'Processing failed repeatedly and was stopped.');
      } else {
        await this.process(job);
      }
    } catch (error: unknown) {
      this.deps.logger.error({ err: error, uploadId: job.id }, 'bulk upload processing failed');
      // Left PROCESSING: the next claim after the stale period resumes it (attempts count up).
    }
    return true;
  }

  private async process(job: {
    id: string;
    organization_id: string;
    school_id: string;
    uploaded_by: string | null;
    confirmed_by: string | null;
  }): Promise<void> {
    const repository = new BulkUploadsRepository(this.deps.db);
    const school = await repository.schoolName(job.organization_id, job.school_id);
    const actorId = job.confirmed_by ?? job.uploaded_by;
    if (!school?.is_active || !actorId) {
      await this.fail(job.id, 'The school is no longer active, so no students were registered.');
      return;
    }
    const context: SchoolContext = {
      organizationId: job.organization_id,
      schoolId: job.school_id,
      schoolName: school.name,
      actorId,
    };

    // Read once per job: every row of one upload is aged on the same cut-off date.
    const cutoff = await readAgeCutoffDate(this.deps.db, job.organization_id);
    for (;;) {
      const rows = await repository.pendingRows(job.id, this.options.batchSize);
      if (rows.length === 0) break;
      for (const row of rows) await this.processRow(context, job.id, row, cutoff);
      await repository.refreshCounts(job.id);
    }
    await this.sendOutstandingActivations(context, job.id);

    await repository.refreshCounts(job.id);
    const upload = await repository.findById(job.id);
    const problems = (upload?.failed_count ?? 0) + (upload?.skipped_count ?? 0);
    const status = problems === 0 ? 'COMPLETED' : 'COMPLETED_WITH_ERRORS';
    await repository.finish(job.id, status, { at: this.registrar.now() });
    await this.deps.audit.record({
      action: 'bulk-uploads.processing.completed',
      outcome: 'success',
      actor: { type: 'system' },
      resource: { type: 'bulk-upload', id: job.id },
      tenant: { organizationId: job.organization_id, schoolId: job.school_id },
      metadata: {
        status,
        created: upload?.created_count ?? 0,
        failed: upload?.failed_count ?? 0,
        skipped: upload?.skipped_count ?? 0,
      },
    });
  }

  private async processRow(
    context: SchoolContext,
    uploadId: string,
    row: UploadRowRecord,
    cutoff: string | null,
  ): Promise<void> {
    const repository = new BulkUploadsRepository(this.deps.db);
    const at = this.registrar.now();
    const existing = await repository.studentFromRow(uploadId, row.row_number);
    if (existing) {
      await repository.markRow(uploadId, row.row_number, {
        status: 'CREATED',
        studentId: existing,
        at,
      });
      return;
    }
    // Checked again: time has passed since the preview (ages, today's date).
    const today = todayInTimeZone(at);
    const checked = checkStudentFields(toFieldInput(row.data), today, cutoff ?? today);
    if (!checked.ok) {
      await repository.markRow(uploadId, row.row_number, {
        status: 'FAILED',
        issues:
          checked.issues.length > 0
            ? checked.issues.map((issue) => ({ ...issue, severity: 'ERROR' as const }))
            : [PROCESSING_ERROR],
        at,
      });
      return;
    }

    let created: CreatedStudent;
    try {
      created = await withTransaction(this.deps.db, async (trx) => {
        const student = await this.registrar.create(
          trx,
          context,
          { fields: checked.fields, age: checked.age },
          { source: 'BULK_UPLOAD', bulkUploadId: uploadId, bulkUploadRow: row.row_number },
        );
        await new BulkUploadsRepository(trx).markRow(uploadId, row.row_number, {
          status: 'CREATED',
          studentId: student.studentId,
          at,
        });
        return student;
      });
    } catch (error: unknown) {
      await this.recordFailure(uploadId, row, error, at);
      return;
    }
    await this.registrar.auditRegistered(context, created, 'BULK_UPLOAD', uploadId);
    await this.registrar.deliverActivation(context, created, created.token, created.expiresAt);
  }

  /** An account created meanwhile is a duplicate (skipped); anything else fails the row. */
  private async recordFailure(
    uploadId: string,
    row: UploadRowRecord,
    error: unknown,
    at: Date,
  ): Promise<void> {
    const repository = new BulkUploadsRepository(this.deps.db);
    const constraint = uniqueViolationConstraint(error);
    if (constraint === 'uq_school_student_registrations_bulk_row') {
      const studentId = await repository.studentFromRow(uploadId, row.row_number);
      await repository.markRow(uploadId, row.row_number, { status: 'CREATED', studentId, at });
      return;
    }
    if (constraint === 'uq_users_email' || constraint === 'uq_users_mobile') {
      const field = constraint === 'uq_users_email' ? 'email' : 'mobile';
      const issue: RowIssue = {
        field,
        code: field === 'email' ? 'DUPLICATE_EMAIL' : 'DUPLICATE_MOBILE',
        message: DUPLICATE_MESSAGES[field],
        severity: 'DUPLICATE',
      };
      await repository.markRow(uploadId, row.row_number, {
        status: 'SKIPPED',
        issues: [...row.issues.filter((item) => item.severity === 'WARNING'), issue],
        at,
      });
      return;
    }
    this.deps.logger.error(
      { err: error, uploadId, rowNumber: row.row_number },
      'bulk upload row failed',
    );
    await repository.markRow(uploadId, row.row_number, {
      status: 'FAILED',
      issues: [PROCESSING_ERROR],
      at,
    });
  }

  /** Students created by an earlier, interrupted run whose activation was never sent. */
  private async sendOutstandingActivations(context: SchoolContext, uploadId: string) {
    const repository = new BulkUploadsRepository(this.deps.db);
    for (;;) {
      const students = await repository.unsentActivations(uploadId, this.options.batchSize);
      if (students.length === 0) return;
      for (const student of students) {
        const fresh = this.registrar.newActivationToken();
        await repository.rotateInvitation(student.student_id, {
          tokenHash: fresh.hash,
          expiresAt: fresh.expiresAt,
        });
        await this.registrar.deliverActivation(
          context,
          {
            studentId: student.student_id,
            name: student.full_name,
            email: student.email,
            mobile: student.mobile,
          },
          fresh.token,
          fresh.expiresAt,
        );
      }
    }
  }

  private async fail(uploadId: string, message: string): Promise<void> {
    const repository = new BulkUploadsRepository(this.deps.db);
    const at = this.registrar.now();
    for (;;) {
      const rows = await repository.pendingRows(uploadId, 500);
      if (rows.length === 0) break;
      for (const row of rows) {
        await repository.markRow(uploadId, row.row_number, {
          status: 'FAILED',
          issues: [{ ...PROCESSING_ERROR, message }],
          at,
        });
      }
    }
    await repository.refreshCounts(uploadId);
    await repository.finish(uploadId, 'FAILED', { at, errorMessage: message });
    const upload = await repository.findById(uploadId);
    await this.deps.audit.record({
      action: 'bulk-uploads.processing.failed',
      outcome: 'failure',
      actor: { type: 'system' },
      resource: { type: 'bulk-upload', id: uploadId },
      tenant: upload
        ? { organizationId: upload.organization_id, schoolId: upload.school_id }
        : undefined,
      metadata: { reason: message },
    });
  }

  /** Expires unconfirmed previews and deletes original files past the retention period. */
  async housekeeping(force = false): Promise<void> {
    const now = this.registrar.now();
    if (!force && now.getTime() - this.lastHousekeeping < this.options.housekeepingEveryMs) return;
    this.lastHousekeeping = now.getTime();
    const settings = this.deps.config.bulkUploads;
    const repository = new BulkUploadsRepository(this.deps.db);
    await repository.expireUnconfirmed(
      new Date(now.getTime() - settings.confirmWithinHours * 3_600_000),
    );
    const files = await repository.filesToPurge(
      new Date(now.getTime() - settings.retentionDays * 86_400_000),
      200,
    );
    for (const file of files) {
      if (file.storage_key) await this.deps.integrations.storage.deleteObject(file.storage_key);
      await repository.markPurged(file.id, now);
    }
  }
}

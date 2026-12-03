import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

/** Tables whose `student_id` moves from the source to the target in a merge. */
export const MERGED_TABLES = [
  'payments',
  'exam_registrations',
  'exam_attempts',
  'results',
] as const;
export type MergedTable = (typeof MERGED_TABLES)[number];

/** Data access for merging duplicate student accounts (ADR 0010). Organization-scoped. */
export class StudentMergeRepository {
  constructor(private readonly db: DbExecutor) {}

  /** Rows of each moved table that belong to the student, plus proctoring rows that follow attempts. */
  async counts(organizationId: string, studentId: string): Promise<Record<string, number>> {
    const { rows } = await sql<Record<string, string>>`
      select
        (select count(*) from payments where organization_id = ${organizationId} and student_id = ${studentId}) as payments,
        (select count(*) from exam_registrations where organization_id = ${organizationId} and student_id = ${studentId}) as exam_registrations,
        (select count(*) from exam_attempts where organization_id = ${organizationId} and student_id = ${studentId}) as exam_attempts,
        (select count(*) from results where organization_id = ${organizationId} and student_id = ${studentId}) as results,
        (select count(*) from proctoring_snapshots ps join exam_attempts a on a.id = ps.attempt_id
          where a.organization_id = ${organizationId} and a.student_id = ${studentId}) as proctoring_snapshots,
        (select count(*) from proctoring_events pe join exam_attempts a on a.id = pe.attempt_id
          where a.organization_id = ${organizationId} and a.student_id = ${studentId}) as proctoring_events
    `.execute(this.db);
    const row = rows[0] ?? {};
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
  }

  /** Exams both students are registered for (the registration is unique per exam and student). */
  async sharedExams(sourceId: string, targetId: string): Promise<string[]> {
    const { rows } = await sql<{ code: string }>`
      select e.code from exam_registrations s
      join exam_registrations t on t.exam_id = s.exam_id and t.student_id = ${targetId}
      join exams e on e.id = s.exam_id
      where s.student_id = ${sourceId}
      order by e.code
    `.execute(this.db);
    return rows.map((row) => row.code);
  }

  async hasPaidRegistrationFee(studentId: string): Promise<boolean> {
    const { rows } = await sql<{ id: string }>`
      select id from payments where student_id = ${studentId} and purpose = 'REGISTRATION_FEE'
        and status in ('SUCCEEDED', 'PARTIALLY_REFUNDED') limit 1
    `.execute(this.db);
    return rows.length > 0;
  }

  async hasAttemptInProgress(studentId: string): Promise<boolean> {
    const { rows } = await sql<{ id: string }>`
      select id from exam_attempts where student_id = ${studentId} and status = 'IN_PROGRESS' limit 1
    `.execute(this.db);
    return rows.length > 0;
  }

  /** Re-points one table's rows from the source to the target; returns how many moved. */
  async move(table: MergedTable, organizationId: string, sourceId: string, targetId: string) {
    const result = await sql`
      update ${sql.table(table)} set student_id = ${targetId}
      where organization_id = ${organizationId} and student_id = ${sourceId}
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /** Marks the source as merged and deactivated (nothing of it is deleted). */
  async closeSource(values: {
    sourceId: string;
    targetId: string;
    by: string;
    reason: string;
    previous: 'ACTIVE' | 'PENDING_PAYMENT';
    at: Date;
  }): Promise<void> {
    await sql`update users set status = 'DISABLED' where id = ${values.sourceId}`.execute(this.db);
    await sql`
      update student_profiles set merged_into_user_id = ${values.targetId}, merged_at = ${values.at},
        deactivated_at = ${values.at}, deactivated_by = ${values.by},
        deactivation_reason = ${values.reason}, status_before_deactivation = ${values.previous}
      where user_id = ${values.sourceId}
    `.execute(this.db);
    await sql`
      update profile_change_requests set status = 'CANCELLED', decided_at = ${values.at},
        decided_by = ${values.by}, decision_reason = 'The account was merged into another one.'
      where student_id = ${values.sourceId} and status = 'PENDING'
    `.execute(this.db);
  }

  /** A target still waiting for its registration fee becomes active when a paid fee moved in. */
  async activateIfFeePaid(targetId: string): Promise<boolean> {
    const result = await sql`
      update users set status = 'ACTIVE'
      where id = ${targetId} and status = 'PENDING_PAYMENT'
        and exists (select 1 from payments where student_id = ${targetId}
          and purpose = 'REGISTRATION_FEE' and status in ('SUCCEEDED', 'PARTIALLY_REFUNDED'))
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0) > 0;
  }

  async insertMerge(values: {
    organizationId: string;
    sourceId: string;
    targetId: string;
    reason: string;
    identityVerification: string;
    moved: Record<string, number>;
    by: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('student_merges')
      .values({
        organization_id: values.organizationId,
        source_student_id: values.sourceId,
        target_student_id: values.targetId,
        reason: values.reason,
        identity_verification: values.identityVerification,
        moved: JSON.stringify(values.moved),
        merged_by: values.by,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }
}

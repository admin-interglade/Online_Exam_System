import { sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  CertificateStatus,
  CertificateType,
  GenerationJobStatus,
  TemplateStatus,
} from './certificates.tables.js';

/**
 * Data access of docs/certificates-api.md. Every admin query is scoped to the caller's
 * organization; every student query to the student. No business rule lives here.
 */

export interface TemplateRow {
  id: string;
  organization_id: string;
  family_id: string;
  version: number;
  is_latest: boolean;
  name: string;
  certificate_type: CertificateType;
  exam_level: string;
  configuration: Record<string, unknown>;
  status: TemplateStatus;
  created_at: Date;
  updated_at: Date;
  issued_count: number;
}

/** A published, finalized evaluation that the eligibility sweep has not handled yet. */
export interface PendingEvaluationRow {
  evaluation_id: string;
  organization_id: string;
  organization_name: string;
  attempt_id: string;
  exam_id: string;
  exam_title: string;
  exam_starts_at: Date | null;
  student_id: string;
  student_name: string;
  school_name: string | null;
  evaluation_version: number;
  qualification_status: 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING_RANKING';
  level_code: string;
  level_name: string;
  level_sequence: number;
  published_at: Date | null;
  overall_rank: number | null;
  overall_total: number | null;
  percentile: string | null;
}

export interface CertificateRow {
  id: string;
  organization_id: string;
  certificate_number: string;
  student_id: string;
  exam_id: string;
  attempt_id: string;
  evaluation_id: string;
  result_version: number;
  revision: number;
  certificate_type: CertificateType;
  exam_level: string;
  exam_cycle: string | null;
  template_id: string | null;
  template_version: number | null;
  status: CertificateStatus;
  snapshot: Record<string, unknown>;
  storage_key: string | null;
  issued_at: Date | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  revocation_reason: string | null;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  created_at: Date;
}

export interface AdminCertificateRow extends CertificateRow {
  exam_title: string;
  level_name: string;
  student_name: string;
  school_name: string | null;
  job_status: GenerationJobStatus | null;
  job_attempts: number | null;
  job_max_attempts: number | null;
  job_error: string | null;
  job_next_run_at: Date | null;
  active_result_version: number | null;
}

export interface JobRow {
  id: string;
  certificate_id: string;
  attempt_count: number;
  max_attempts: number;
}

const ADMIN_COLUMNS = sql`
  c.*, e.title as exam_title, l.name as level_name, sp.full_name as student_name,
  coalesce(s.name, sp.school_name_other) as school_name,
  j.status as job_status, j.attempt_count as job_attempts, j.max_attempts as job_max_attempts,
  j.error_message as job_error, j.next_run_at as job_next_run_at,
  (select ev.evaluation_version from exam_evaluations ev
    where ev.attempt_id = c.attempt_id and ev.is_active and ev.status = 'COMPLETED'
    limit 1) as active_result_version
`;
const ADMIN_FROM = sql`
  from certificates c
  join exams e on e.id = c.exam_id
  join exam_levels l on l.id = e.exam_level_id
  join student_profiles sp on sp.user_id = c.student_id
  left join schools s on s.id = sp.school_id
  left join certificate_generation_jobs j on j.certificate_id = c.id
`;

export class CertificatesRepository {
  constructor(private readonly db: DbExecutor) {}

  // --- templates -------------------------------------------------------------------------------

  async listTemplates(
    organizationId: string,
    filter: {
      certificateType?: CertificateType | undefined;
      level?: string | undefined;
      status?: TemplateStatus | undefined;
      includeHistory: boolean;
    },
  ): Promise<TemplateRow[]> {
    const result = await sql<TemplateRow>`
      select t.*, (select count(*)::int from certificates c where c.template_id = t.id) as issued_count
      from certificate_templates t
      where t.organization_id = ${organizationId}
        ${filter.includeHistory ? sql`` : sql`and t.is_latest`}
        ${filter.certificateType ? sql`and t.certificate_type = ${filter.certificateType}` : sql``}
        ${filter.level ? sql`and t.exam_level = ${filter.level}` : sql``}
        ${filter.status ? sql`and t.status = ${filter.status}` : sql``}
      order by t.exam_level, t.certificate_type, t.name, t.version desc
    `.execute(this.db);
    return result.rows;
  }

  async templateById(
    organizationId: string,
    id: string,
    lock = false,
  ): Promise<TemplateRow | undefined> {
    const result = await sql<TemplateRow>`
      select t.*, (select count(*)::int from certificates c where c.template_id = t.id) as issued_count
      from certificate_templates t
      where t.id = ${id} and t.organization_id = ${organizationId}
      ${lock ? sql`for update of t` : sql``}
    `.execute(this.db);
    return result.rows[0];
  }

  async insertTemplate(values: {
    organizationId: string;
    familyId: string | null;
    version: number;
    name: string;
    certificateType: CertificateType;
    level: string;
    configuration: Record<string, unknown>;
    status: TemplateStatus;
    userId: string;
  }): Promise<string> {
    const row = await this.db
      .insertInto('certificate_templates')
      .values({
        organization_id: values.organizationId,
        // A new family takes the id of its first version (set right after the insert).
        family_id: values.familyId ?? sql<string>`gen_random_uuid()`,
        version: values.version,
        name: values.name,
        certificate_type: values.certificateType,
        exam_level: values.level,
        configuration: JSON.stringify(values.configuration),
        status: values.status,
        created_by: values.userId,
        updated_by: values.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (!values.familyId) {
      await this.db
        .updateTable('certificate_templates')
        .set({ family_id: row.id })
        .where('id', '=', row.id)
        .execute();
    }
    return row.id;
  }

  async updateTemplateInPlace(
    id: string,
    values: {
      name: string;
      certificateType: CertificateType;
      level: string;
      configuration: Record<string, unknown>;
      userId: string;
    },
  ): Promise<void> {
    await this.db
      .updateTable('certificate_templates')
      .set({
        name: values.name,
        certificate_type: values.certificateType,
        exam_level: values.level,
        configuration: JSON.stringify(values.configuration),
        updated_by: values.userId,
        updated_at: sql<Date>`now()`,
      })
      .where('id', '=', id)
      .execute();
  }

  /** The previous version stays as it was (history), only no longer the latest or active. */
  async retireVersion(id: string, userId: string): Promise<void> {
    await this.db
      .updateTable('certificate_templates')
      .set({
        is_latest: false,
        status: 'INACTIVE',
        updated_by: userId,
        updated_at: sql<Date>`now()`,
      })
      .where('id', '=', id)
      .execute();
  }

  /** Deactivates the other active templates of a type and level; returns their ids. */
  async deactivateOthers(
    organizationId: string,
    certificateType: CertificateType,
    level: string,
    exceptFamilyId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await this.db
      .updateTable('certificate_templates')
      .set({ status: 'INACTIVE', updated_by: userId, updated_at: sql<Date>`now()` })
      .where('organization_id', '=', organizationId)
      .where('certificate_type', '=', certificateType)
      .where('exam_level', '=', level)
      .where('status', '=', 'ACTIVE')
      .where('is_latest', '=', true)
      .where('family_id', '!=', exceptFamilyId)
      .returning('id')
      .execute();
    return rows.map((row) => row.id);
  }

  async setTemplateStatus(id: string, status: TemplateStatus, userId: string): Promise<void> {
    await this.db
      .updateTable('certificate_templates')
      .set({ status, updated_by: userId, updated_at: sql<Date>`now()` })
      .where('id', '=', id)
      .execute();
  }

  async activeTemplateFor(organizationId: string, type: CertificateType, level: string) {
    return this.db
      .selectFrom('certificate_templates')
      .select(['id', 'version', 'configuration'])
      .where('organization_id', '=', organizationId)
      .where('certificate_type', '=', type)
      .where('exam_level', '=', level)
      .where('status', '=', 'ACTIVE')
      .where('is_latest', '=', true)
      .executeTakeFirst();
  }

  /** The exact template version a certificate was issued with (whatever its status now). */
  async templateVersion(id: string) {
    return this.db
      .selectFrom('certificate_templates')
      .select(['id', 'name', 'version', 'configuration'])
      .where('id', '=', id)
      .executeTakeFirst();
  }

  // --- eligibility sweep -------------------------------------------------------------------------

  async pendingEvaluations(limit: number): Promise<PendingEvaluationRow[]> {
    const result = await sql<PendingEvaluationRow>`
      select ev.id as evaluation_id, ev.organization_id, o.name as organization_name,
             ev.attempt_id, ev.exam_id, e.title as exam_title, e.starts_at as exam_starts_at,
             ev.student_id, sp.full_name as student_name,
             coalesce(s.name, sp.school_name_other) as school_name,
             ev.evaluation_version, ev.qualification_status,
             l.code as level_code, l.name as level_name, l.sequence as level_sequence,
             r.published_at, rk.overall_rank, rk.overall_total, rk.percentile
      from exam_evaluations ev
      join results r on r.attempt_id = ev.attempt_id and r.status = 'PUBLISHED'
      join exams e on e.id = ev.exam_id
      join exam_levels l on l.id = e.exam_level_id
      join organizations o on o.id = ev.organization_id
      join student_profiles sp on sp.user_id = ev.student_id
      left join schools s on s.id = sp.school_id
      left join exam_rankings rk on rk.evaluation_id = ev.id
      where ev.is_active and ev.status = 'COMPLETED'
        and ev.qualification_status <> 'PENDING_RANKING'
        and not exists (select 1 from certificate_result_checks c where c.evaluation_id = ev.id)
      order by r.published_at nulls last, ev.id
      limit ${limit}
    `.execute(this.db);
    return result.rows;
  }

  /** Idempotent: a retried sweep finds the first revision already there and creates nothing. */
  async insertCertificateIfAbsent(values: {
    organizationId: string;
    number: string;
    studentId: string;
    examId: string;
    attemptId: string;
    evaluationId: string;
    resultVersion: number;
    revision: number;
    type: CertificateType;
    level: string;
    examCycle: string | null;
    snapshot: Record<string, unknown>;
    supersedesId?: string | null;
    createdBy?: string | null;
  }): Promise<string | null> {
    const row = await this.db
      .insertInto('certificates')
      .values({
        organization_id: values.organizationId,
        certificate_number: values.number,
        student_id: values.studentId,
        exam_id: values.examId,
        attempt_id: values.attemptId,
        evaluation_id: values.evaluationId,
        result_version: values.resultVersion,
        revision: values.revision,
        certificate_type: values.type,
        exam_level: values.level,
        exam_cycle: values.examCycle,
        snapshot: JSON.stringify(values.snapshot),
        supersedes_id: values.supersedesId ?? null,
        created_by: values.createdBy ?? null,
      })
      .onConflict((conflict) =>
        conflict
          .columns(['student_id', 'exam_id', 'certificate_type', 'result_version', 'revision'])
          .doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    return row?.id ?? null;
  }

  async insertJob(certificateId: string, maxAttempts: number): Promise<void> {
    await this.db
      .insertInto('certificate_generation_jobs')
      .values({ certificate_id: certificateId, max_attempts: maxAttempts })
      .onConflict((conflict) => conflict.column('certificate_id').doNothing())
      .execute();
  }

  async markChecked(evaluationId: string, created: number): Promise<void> {
    await this.db
      .insertInto('certificate_result_checks')
      .values({ evaluation_id: evaluationId, certificates_created: created })
      .onConflict((conflict) => conflict.column('evaluation_id').doNothing())
      .execute();
  }

  // --- generation jobs ---------------------------------------------------------------------------

  async claimJob(now: Date): Promise<JobRow | undefined> {
    const result = await sql<JobRow>`
      update certificate_generation_jobs j
      set status = 'PROCESSING', locked_at = ${now}, started_at = coalesce(j.started_at, ${now}),
          attempt_count = j.attempt_count + 1, updated_at = ${now}
      where j.id = (
        select id from certificate_generation_jobs
        where status in ('QUEUED', 'FAILED') and next_run_at <= ${now}
        order by next_run_at
        for update skip locked
        limit 1
      )
      returning j.id, j.certificate_id, j.attempt_count, j.max_attempts
    `.execute(this.db);
    return result.rows[0];
  }

  /** Jobs whose worker vanished: retried, or dead once out of attempts. */
  async releaseStuckJobs(lockedBefore: Date, now: Date): Promise<number> {
    const result = await this.db
      .updateTable('certificate_generation_jobs')
      .set({
        status: sql<GenerationJobStatus>`case when attempt_count >= max_attempts then 'DEAD' else 'FAILED' end`,
        error_message: 'Generation did not finish in time.',
        next_run_at: now,
        locked_at: null,
        updated_at: now,
      })
      .where('status', '=', 'PROCESSING')
      .where('locked_at', '<', lockedBefore)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  }

  async finishJob(id: string, now: Date): Promise<void> {
    await this.db
      .updateTable('certificate_generation_jobs')
      .set({
        status: 'COMPLETED',
        error_message: null,
        locked_at: null,
        completed_at: now,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
  }

  async failJob(
    id: string,
    values: { dead: boolean; error: string; nextRunAt: Date; now: Date },
  ): Promise<void> {
    await this.db
      .updateTable('certificate_generation_jobs')
      .set({
        status: values.dead ? 'DEAD' : 'FAILED',
        error_message: values.error,
        next_run_at: values.nextRunAt,
        locked_at: null,
        updated_at: values.now,
      })
      .where('id', '=', id)
      .execute();
  }

  /** Puts a certificate's job back in the queue with a fresh set of attempts. */
  async requeueJob(certificateId: string, maxAttempts: number, now: Date): Promise<void> {
    await sql`
      insert into certificate_generation_jobs (certificate_id, max_attempts, next_run_at)
      values (${certificateId}, ${maxAttempts}, ${now})
      on conflict (certificate_id) do update
        set status = 'QUEUED', attempt_count = 0, error_message = null, next_run_at = ${now},
            locked_at = null, completed_at = null, updated_at = ${now}
    `.execute(this.db);
  }

  // --- certificates ------------------------------------------------------------------------------

  async certificateById(id: string, lock = false): Promise<CertificateRow | undefined> {
    const result = await sql<CertificateRow>`
      select * from certificates where id = ${id} ${lock ? sql`for update` : sql``}
    `.execute(this.db);
    return result.rows[0];
  }

  async certificateByNumber(number: string): Promise<CertificateRow | undefined> {
    const result = await sql<CertificateRow>`
      select * from certificates where certificate_number = ${number}
    `.execute(this.db);
    return result.rows[0];
  }

  async numberOf(id: string | null): Promise<string | null> {
    if (!id) return null;
    const row = await this.db
      .selectFrom('certificates')
      .select('certificate_number')
      .where('id', '=', id)
      .executeTakeFirst();
    return row?.certificate_number ?? null;
  }

  async setIssued(
    id: string,
    values: {
      templateId: string;
      templateVersion: number;
      storageKey: string;
      sha256: string;
      issuedAt: Date;
    },
  ): Promise<boolean> {
    const result = await this.db
      .updateTable('certificates')
      .set({
        status: 'ISSUED',
        template_id: values.templateId,
        template_version: values.templateVersion,
        storage_key: values.storageKey,
        content_sha256: values.sha256,
        issued_at: values.issuedAt,
        updated_at: values.issuedAt,
      })
      .where('id', '=', id)
      .where('status', '=', 'GENERATING')
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  }

  /** Re-stores a lost file of an issued certificate (same content, same key). */
  async setStorageKey(id: string, storageKey: string): Promise<void> {
    await this.db
      .updateTable('certificates')
      .set({ storage_key: storageKey })
      .where('id', '=', id)
      .execute();
  }

  /**
   * Once a certificate is issued, the earlier issued certificates of the same student, exam and
   * type (older result versions or revisions) are superseded by it. Returns their ids.
   */
  async supersedeOlder(certificate: CertificateRow, now: Date): Promise<string[]> {
    const rows = await sql<{ id: string }>`
      update certificates set status = 'SUPERSEDED', superseded_by_id = ${certificate.id},
             updated_at = ${now}
      where student_id = ${certificate.student_id} and exam_id = ${certificate.exam_id}
        and certificate_type = ${certificate.certificate_type} and status = 'ISSUED'
        and id <> ${certificate.id}
        and (result_version, revision) < (${certificate.result_version}, ${certificate.revision})
      returning id
    `.execute(this.db);
    return rows.rows.map((row) => row.id);
  }

  async revoke(id: string, values: { by: string; reason: string; now: Date }): Promise<void> {
    await this.db
      .updateTable('certificates')
      .set({
        status: 'REVOKED',
        revoked_at: values.now,
        revoked_by: values.by,
        revocation_reason: values.reason,
        updated_at: values.now,
      })
      .where('id', '=', id)
      .execute();
    // A revoked certificate is not generated any further.
    await this.db
      .updateTable('certificate_generation_jobs')
      .set({ status: 'DEAD', error_message: 'Revoked.', locked_at: null, updated_at: values.now })
      .where('certificate_id', '=', id)
      .where('status', 'in', ['QUEUED', 'FAILED'])
      .execute();
  }

  async nextRevision(certificate: CertificateRow): Promise<number> {
    const row = await this.db
      .selectFrom('certificates')
      .select((eb) => eb.fn.max('revision').as('revision'))
      .where('student_id', '=', certificate.student_id)
      .where('exam_id', '=', certificate.exam_id)
      .where('certificate_type', '=', certificate.certificate_type)
      .where('result_version', '=', certificate.result_version)
      .executeTakeFirst();
    return (row?.revision ?? certificate.revision) + 1;
  }

  /** A newer revision of this certificate that is still being generated. */
  async pendingRevisionOf(id: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('certificates')
      .select('certificate_number')
      .where('supersedes_id', '=', id)
      .where('status', '=', 'GENERATING')
      .executeTakeFirst();
    return row?.certificate_number ?? null;
  }

  /** The student's current name and school and the organization's name (for a regeneration). */
  async currentNames(studentId: string, organizationId: string) {
    const result = await sql<{
      student_name: string;
      school_name: string | null;
      organization_name: string;
    }>`
      select sp.full_name as student_name, coalesce(s.name, sp.school_name_other) as school_name,
             o.name as organization_name
      from student_profiles sp
      join organizations o on o.id = ${organizationId}
      left join schools s on s.id = sp.school_id
      where sp.user_id = ${studentId}
    `.execute(this.db);
    return result.rows[0];
  }

  async insertEvent(values: {
    certificateId: string;
    event: string;
    actorId?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.db
      .insertInto('certificate_events')
      .values({
        certificate_id: values.certificateId,
        event: values.event,
        actor_id: values.actorId ?? null,
        reason: values.reason ?? null,
        metadata: JSON.stringify(values.metadata ?? {}),
      })
      .execute();
  }

  async events(certificateId: string) {
    const result = await sql<{
      event: string;
      created_at: Date;
      actor: string | null;
      reason: string | null;
    }>`
      select ce.event, ce.created_at, coalesce(u.display_name, u.email) as actor, ce.reason
      from certificate_events ce
      left join users u on u.id = ce.actor_id
      where ce.certificate_id = ${certificateId}
      order by ce.created_at, ce.id
    `.execute(this.db);
    return result.rows;
  }

  async userLabel(userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const row = await this.db
      .selectFrom('users')
      .select(['display_name', 'email'])
      .where('id', '=', userId)
      .executeTakeFirst();
    return row ? (row.display_name ?? row.email) : null;
  }

  /** Organization name for documents (snapshot fallback). */
  async organizationName(organizationId: string): Promise<string> {
    const row = await this.db
      .selectFrom('organizations')
      .select('name')
      .where('id', '=', organizationId)
      .executeTakeFirst();
    return row?.name ?? 'Online Examination System';
  }

  // --- student -----------------------------------------------------------------------------------

  /** The student's own certificates; superseded copies are replaced by their newer one. */
  async studentCertificates(studentId: string) {
    const result = await sql<CertificateRow & { exam_title: string; level_name: string }>`
      select c.*, e.title as exam_title, l.name as level_name
      from certificates c
      join exams e on e.id = c.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where c.student_id = ${studentId} and c.status <> 'SUPERSEDED'
      order by coalesce(c.issued_at, c.created_at) desc, c.certificate_number
    `.execute(this.db);
    return result.rows;
  }

  async examTitle(examId: string): Promise<string> {
    const row = await this.db
      .selectFrom('exams')
      .select('title')
      .where('id', '=', examId)
      .executeTakeFirst();
    return row?.title ?? '';
  }

  // --- admin -------------------------------------------------------------------------------------

  async adminList(
    organizationId: string,
    filter: {
      q?: string | undefined;
      level?: string | undefined;
      examCycle?: string | undefined;
      certificateType?: CertificateType | undefined;
      status?: CertificateStatus | undefined;
      failedOnly: boolean;
    },
    page: { limit: number; offset: number },
  ): Promise<{ rows: AdminCertificateRow[]; total: number }> {
    const pattern = filter.q ? `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const where = sql`
      where c.organization_id = ${organizationId}
        ${pattern ? sql`and (c.certificate_number ilike ${pattern} or sp.full_name ilike ${pattern})` : sql``}
        ${filter.level ? sql`and c.exam_level = ${filter.level}` : sql``}
        ${filter.examCycle ? sql`and c.exam_cycle = ${filter.examCycle}` : sql``}
        ${filter.certificateType ? sql`and c.certificate_type = ${filter.certificateType}` : sql``}
        ${filter.status ? sql`and c.status = ${filter.status}` : sql``}
        ${filter.failedOnly ? sql`and j.status in ('FAILED', 'DEAD')` : sql``}
    `;
    const [rows, count] = await Promise.all([
      sql<AdminCertificateRow>`
        select ${ADMIN_COLUMNS} ${ADMIN_FROM} ${where}
        order by coalesce(c.issued_at, c.created_at) desc, c.certificate_number
        limit ${page.limit} offset ${page.offset}
      `.execute(this.db),
      sql<{ total: number }>`select count(*)::int as total ${ADMIN_FROM} ${where}`.execute(this.db),
    ]);
    return { rows: rows.rows, total: count.rows[0]?.total ?? 0 };
  }

  async adminCertificate(
    organizationId: string,
    number: string,
  ): Promise<AdminCertificateRow | undefined> {
    const result = await sql<AdminCertificateRow>`
      select ${ADMIN_COLUMNS} ${ADMIN_FROM}
      where c.organization_id = ${organizationId} and c.certificate_number = ${number}
    `.execute(this.db);
    return result.rows[0];
  }

  // --- scorecards --------------------------------------------------------------------------------

  /** What the result view does not carry: school, category, exam date and the evaluation. */
  async scorecardFacts(attemptId: string, studentId: string) {
    const result = await sql<{
      organization_id: string;
      evaluation_id: string;
      evaluation_version: number;
      school_name: string | null;
      category_name: string | null;
      exam_date: Date | null;
      exam_starts_at: Date | null;
    }>`
      select ev.organization_id, ev.id as evaluation_id, ev.evaluation_version,
             coalesce(s.name, sp.school_name_other) as school_name, sc.name as category_name,
             coalesce(a.submitted_at, a.started_at) as exam_date, e.starts_at as exam_starts_at
      from exam_attempts a
      join exams e on e.id = a.exam_id
      join exam_evaluations ev on ev.attempt_id = a.id and ev.is_active and ev.status = 'COMPLETED'
      join student_profiles sp on sp.user_id = a.student_id
      left join schools s on s.id = sp.school_id
      left join student_categories sc on sc.id = coalesce(ev.category_id, sp.category_id)
      where a.id = ${attemptId} and a.student_id = ${studentId}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Idempotent: one scorecard per attempt and result version. */
  async findOrCreateScorecard(values: {
    organizationId: string;
    attemptId: string;
    studentId: string;
    evaluationId: string;
    resultVersion: number;
    number: string;
  }) {
    await this.db
      .insertInto('scorecards')
      .values({
        organization_id: values.organizationId,
        attempt_id: values.attemptId,
        student_id: values.studentId,
        evaluation_id: values.evaluationId,
        result_version: values.resultVersion,
        scorecard_number: values.number,
      })
      .onConflict((conflict) => conflict.columns(['attempt_id', 'result_version']).doNothing())
      .execute();
    return this.db
      .selectFrom('scorecards')
      .selectAll()
      .where('attempt_id', '=', values.attemptId)
      .where('result_version', '=', values.resultVersion)
      .executeTakeFirstOrThrow();
  }

  async scorecardById(id: string) {
    return this.db.selectFrom('scorecards').selectAll().where('id', '=', id).executeTakeFirst();
  }

  async setScorecardStored(id: string, storageKey: string, at: Date): Promise<void> {
    await this.db
      .updateTable('scorecards')
      .set({ storage_key: storageKey, generated_at: at })
      .where('id', '=', id)
      .execute();
  }
}

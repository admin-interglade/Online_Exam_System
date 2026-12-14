import { type Selectable, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { ExamCachePrewarmRunsTable, PrewarmFailureReason } from './exam-paper-cache.tables.js';

/** Exams the pre-warm worker looks after: published and not finished. */
const WARMABLE_STATUSES = ['PUBLISHED', 'SCHEDULED'] as const;

/** How long a claimed run is protected from other workers; renewed between batches. */
export const LEASE_MS = 5 * 60_000;

export interface WarmableExam {
  id: string;
  organization_id: string;
  category_id: string;
  exam_level_id: string;
  template_version_id: string | null;
  paper_version: number;
  starts_at: Date | null;
  ends_at: Date | null;
  duration_minutes: number;
}

export type RunRow = Selectable<ExamCachePrewarmRunsTable>;

export interface PendingPaper {
  id: string;
  scope: 'COMMON' | 'STUDENT';
  student_id: string | null;
  content: unknown;
  content_bytes: number;
}

/** Data access of exam paper pre-warming. */
export class ExamPaperCacheRepository {
  constructor(private readonly db: DbExecutor) {}

  async exam(examId: string): Promise<WarmableExam | undefined> {
    return this.db
      .selectFrom('exams')
      .select([
        'id',
        'organization_id',
        'category_id',
        'exam_level_id',
        'template_version_id',
        'paper_version',
        'starts_at',
        'ends_at',
        'duration_minutes',
      ])
      .where('id', '=', examId)
      .executeTakeFirst();
  }

  async examInOrganization(organizationId: string, examId: string) {
    return this.db
      .selectFrom('exams')
      .select(['id', 'organization_id', 'status', 'paper_version', 'starts_at', 'ends_at'])
      .where('id', '=', examId)
      .where('organization_id', '=', organizationId)
      .where('status', '!=', 'DRAFT')
      .executeTakeFirst();
  }

  /** Creates PENDING runs for exams starting within the lead time that have none yet. */
  async scheduleDue(now: Date, leadMinutes: number, limit: number): Promise<number> {
    const result = await sql`
      insert into exam_cache_prewarm_runs (organization_id, exam_id, paper_version, next_attempt_at)
      select e.organization_id, e.id, e.paper_version, ${now}
        from exams e
       where e.status in (${sql.join(WARMABLE_STATUSES)})
         and e.starts_at is not null
         and e.starts_at <= ${now}::timestamptz + make_interval(mins => ${leadMinutes})
         and coalesce(e.ends_at, e.starts_at) > ${now}
         and not exists (
           select 1 from exam_cache_prewarm_runs r
            where r.exam_id = e.id and r.paper_version = e.paper_version)
       order by e.starts_at
       limit ${limit}
      on conflict (exam_id, paper_version) do nothing
    `.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /**
   * Claims one due run (FOR UPDATE SKIP LOCKED, so any number of instances can run the worker):
   * a new or retryable run of an exam that has not ended and whose paper version is current, or
   * a RUNNING run whose lease expired (its worker died).
   */
  async claim(now: Date, maxAttempts: number): Promise<RunRow | undefined> {
    const result = await sql<RunRow>`
      update exam_cache_prewarm_runs set
        status = 'RUNNING',
        attempt_count = attempt_count + 1,
        lease_until = ${new Date(now.getTime() + LEASE_MS)},
        started_at = ${now},
        finished_at = null
      where id = (
        select r.id from exam_cache_prewarm_runs r
          join exams e on e.id = r.exam_id
         where r.paper_version = e.paper_version
           and coalesce(e.ends_at, e.starts_at) > ${now}
           and (
             (r.status in ('PENDING', 'INCOMPLETE', 'FAILED')
               and r.next_attempt_at <= ${now} and r.attempt_count < ${maxAttempts})
             or (r.status = 'RUNNING' and r.lease_until < ${now})
           )
         order by r.next_attempt_at
         limit 1
         for update of r skip locked)
      returning *
    `.execute(this.db);
    return result.rows[0];
  }

  async renewLease(runId: string, now: Date): Promise<void> {
    await this.db
      .updateTable('exam_cache_prewarm_runs')
      .set({ lease_until: new Date(now.getTime() + LEASE_MS) })
      .where('id', '=', runId)
      .where('status', '=', 'RUNNING')
      .execute();
  }

  async finish(
    runId: string,
    values: {
      status: 'READY' | 'INCOMPLETE' | 'FAILED';
      expected: number;
      generated: number;
      cached: number;
      failed: number;
      payloadBytes: number;
      redisUsedMemoryBytes: number | null;
      failureReason: PrewarmFailureReason | null;
      failures: { reason: string; count: number }[];
      finishedAt: Date;
      durationMs: number;
      nextAttemptAt: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('exam_cache_prewarm_runs')
      .set({
        status: values.status,
        expected_papers: values.expected,
        generated_papers: values.generated,
        cached_papers: values.cached,
        failed_papers: values.failed,
        payload_bytes: values.payloadBytes,
        redis_used_memory_bytes: values.redisUsedMemoryBytes,
        failure_reason: values.failureReason,
        failures: JSON.stringify(values.failures.slice(0, 20)),
        lease_until: null,
        finished_at: values.finishedAt,
        duration_ms: values.durationMs,
        next_attempt_at: values.nextAttemptAt,
      })
      .where('id', '=', runId)
      .execute();
  }

  /** Students with a confirmed registration for the exam (the papers to prepare). */
  async confirmedStudents(examId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('exam_registrations')
      .select('student_id')
      .where('exam_id', '=', examId)
      .where('status', '=', 'CONFIRMED')
      .orderBy('student_id')
      .execute();
    return rows.map((row) => row.student_id);
  }

  /** Students that already hold an unconsumed paper at this version. */
  async studentsWithPaper(examId: string, paperVersion: number): Promise<Set<string>> {
    const rows = await this.db
      .selectFrom('exam_paper_snapshots')
      .select('student_id')
      .where('exam_id', '=', examId)
      .where('paper_version', '=', paperVersion)
      .where('scope', '=', 'STUDENT')
      .where('consumed_at', 'is', null)
      .execute();
    return new Set(rows.flatMap((row) => (row.student_id ? [row.student_id] : [])));
  }

  /** The papers to cache, in pages (keyset on id) so memory stays bounded. */
  async papersPage(
    examId: string,
    paperVersion: number,
    afterId: string | null,
    limit: number,
  ): Promise<PendingPaper[]> {
    let query = this.db
      .selectFrom('exam_paper_snapshots')
      .select(['id', 'scope', 'student_id', 'content', 'content_bytes'])
      .where('exam_id', '=', examId)
      .where('paper_version', '=', paperVersion)
      .where((eb) => eb.or([eb('scope', '=', 'COMMON'), eb('consumed_at', 'is', null)]))
      .orderBy('id')
      .limit(limit);
    if (afterId) query = query.where('id', '>', afterId);
    return query.execute();
  }

  async latestRun(examId: string): Promise<RunRow | undefined> {
    return this.db
      .selectFrom('exam_cache_prewarm_runs')
      .selectAll()
      .where('exam_id', '=', examId)
      .orderBy('paper_version', 'desc')
      .limit(1)
      .executeTakeFirst();
  }

  /** Queues (or re-queues) the run of the exam's current paper version to start now. */
  async requestRun(
    exam: { id: string; organization_id: string; paper_version: number },
    requestedBy: string,
    now: Date,
  ): Promise<void> {
    await sql`
      insert into exam_cache_prewarm_runs
        (organization_id, exam_id, paper_version, requested_by, next_attempt_at)
      values (${exam.organization_id}, ${exam.id}, ${exam.paper_version}, ${requestedBy}, ${now})
      on conflict (exam_id, paper_version) do update set
        status = case when exam_cache_prewarm_runs.status = 'RUNNING'
                      then exam_cache_prewarm_runs.status else 'PENDING' end,
        attempt_count = 0,
        requested_by = excluded.requested_by,
        next_attempt_at = excluded.next_attempt_at
    `.execute(this.db);
  }
}

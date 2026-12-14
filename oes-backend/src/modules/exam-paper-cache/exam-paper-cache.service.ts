import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import {
  type CacheService,
  type CacheStatsSnapshot,
  type CacheTtlPolicy,
  paperTtlSeconds,
} from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import type { MetricsRecorder } from '../../observability/metrics.js';
import { composeAttemptPaper, createSnapshot, paperCacheKey } from '../exam-runner/index.js';

import {
  ExamPaperCacheRepository,
  type RunRow,
  type WarmableExam,
} from './exam-paper-cache.repository.js';
import type { PrewarmFailureReason } from './exam-paper-cache.tables.js';

export interface ExamPaperCacheDeps {
  readonly db: Kysely<Database>;
  readonly cache: CacheService;
  readonly ttl: CacheTtlPolicy;
  readonly audit: Auditor;
  readonly logger: Logger;
  readonly metrics: MetricsRecorder;
  readonly options: {
    readonly leadMinutes: number;
    readonly maxAttempts: number;
    readonly batchSize: number;
  };
  readonly now?: () => Date;
}

const SYSTEM_ACTOR = { type: 'system' as const, id: null };
/** Exams scheduled per sweep; the next sweep picks up the rest. */
const SCHEDULE_LIMIT = 50;
/** Papers written to / verified in Redis per round trip. */
const CACHE_PAGE = 200;

export interface PrewarmOutcome {
  readonly status: 'READY' | 'INCOMPLETE' | 'FAILED';
  readonly expected: number;
  readonly generated: number;
  readonly cached: number;
  readonly failed: number;
  readonly failureReason: PrewarmFailureReason | null;
}

export interface CacheReadinessDto {
  examId: string;
  paperVersion: number;
  cacheEnabled: boolean;
  status: 'NOT_SCHEDULED' | 'PENDING' | 'RUNNING' | 'READY' | 'INCOMPLETE' | 'FAILED';
  expectedPapers: number;
  generatedPapers: number;
  cachedPapers: number;
  failedPapers: number;
  payloadBytes: number;
  redisUsedMemoryBytes: number | null;
  failureReason: string | null;
  failures: { reason: string; count: number }[];
  attemptCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  nextAttemptAt: string | null;
  /** The run is for an older paper version: a new run will prepare the current one. */
  stale: boolean;
}

/** Retry delay of a run that did not reach READY: 1 min doubling, at most 15 min. */
function retryDelayMs(attempt: number): number {
  return Math.min(15 * 60_000, 60_000 * 2 ** Math.max(0, attempt - 1));
}

/**
 * Exam paper pre-warming (docs/caching.md "Pre-warming"). Before an exam starts, prepares every
 * paper (persisted in PostgreSQL first, Redis second), checks what reached Redis, and records the
 * counts. Anything short of READY is logged at error level and audited so operations can act
 * before the exam opens; the durable snapshots remain the fallback either way.
 */
export class ExamPaperCacheService {
  constructor(private readonly deps: ExamPaperCacheDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  // --- worker -----------------------------------------------------------------------------------

  /** Queues runs for exams entering the pre-warm window. */
  async schedule(): Promise<number> {
    return new ExamPaperCacheRepository(this.deps.db).scheduleDue(
      this.now(),
      this.deps.options.leadMinutes,
      SCHEDULE_LIMIT,
    );
  }

  /** Claims and processes one run. Resolves false when nothing was due. */
  async runOnce(): Promise<boolean> {
    const repository = new ExamPaperCacheRepository(this.deps.db);
    const run = await repository.claim(this.now(), this.deps.options.maxAttempts);
    if (!run) return false;
    await this.process(run);
    return true;
  }

  private async process(run: RunRow): Promise<PrewarmOutcome> {
    const started = this.now();
    const log = this.deps.logger.child({ examId: run.exam_id, paperVersion: run.paper_version });
    const repository = new ExamPaperCacheRepository(this.deps.db);
    let outcome: PrewarmOutcome;
    let payloadBytes = 0;
    try {
      const exam = await repository.exam(run.exam_id);
      if (!exam || exam.paper_version !== run.paper_version) {
        outcome = {
          status: 'FAILED',
          expected: 0,
          generated: 0,
          cached: 0,
          failed: 0,
          failureReason: 'PAPER_VERSION_CHANGED',
        };
      } else {
        const generated = await this.generate(exam, run.id);
        const cachedResult = await this.cachePapers(exam);
        payloadBytes = cachedResult.payloadBytes;
        outcome = this.evaluate(generated, cachedResult);
      }
    } catch (error: unknown) {
      log.error({ err: error }, 'exam paper pre-warm run failed');
      outcome = {
        status: 'FAILED',
        expected: 0,
        generated: 0,
        cached: 0,
        failed: 0,
        failureReason: 'ERROR',
      };
    }

    const finishedAt = this.now();
    // Without Redis there is nothing to retry for; a changed paper version gets its own run.
    const retryable =
      outcome.status !== 'READY' &&
      outcome.failureReason !== 'CACHE_DISABLED' &&
      outcome.failureReason !== 'PAPER_VERSION_CHANGED';
    const nextAttemptAt = retryable
      ? new Date(finishedAt.getTime() + retryDelayMs(run.attempt_count))
      : new Date('9999-12-31T00:00:00Z');
    const redisUsedMemoryBytes = await this.deps.cache.usedMemoryBytes();
    await repository.finish(run.id, {
      status: outcome.status,
      expected: outcome.expected,
      generated: outcome.generated,
      cached: outcome.cached,
      failed: outcome.failed,
      payloadBytes,
      redisUsedMemoryBytes,
      failureReason: outcome.failureReason,
      failures:
        outcome.failureReason && outcome.failed > 0
          ? [{ reason: outcome.failureReason, count: outcome.failed }]
          : [],
      finishedAt,
      durationMs: finishedAt.getTime() - started.getTime(),
      nextAttemptAt,
    });
    await this.report(run, outcome, finishedAt.getTime() - started.getTime(), log);
    return outcome;
  }

  /**
   * Makes sure every paper exists in PostgreSQL: the COMMON paper of a fixed-question exam, or
   * one STUDENT paper per confirmed registration. Papers are written in batches, each in its own
   * transaction, so a failure keeps what was already prepared.
   */
  private async generate(
    exam: WarmableExam,
    runId: string,
  ): Promise<{ expected: number; generated: number; notReady: boolean }> {
    const repository = new ExamPaperCacheRepository(this.deps.db);
    const input = {
      organizationId: exam.organization_id,
      examId: exam.id,
      categoryId: exam.category_id,
      examLevelId: exam.exam_level_id,
      templateVersionId: exam.template_version_id,
    };
    const probe = await composeAttemptPaper(this.deps.db, input);
    if (!probe || probe.questions.length === 0) {
      return { expected: 1, generated: 0, notReady: true };
    }
    if (probe.fixed) {
      await createSnapshot(this.deps.db, {
        ...input,
        paperVersion: exam.paper_version,
        scope: 'COMMON',
        studentId: null,
        source: 'PREWARM',
        questions: probe.questions,
      });
      return { expected: 1, generated: 1, notReady: false };
    }

    const students = await repository.confirmedStudents(exam.id);
    const prepared = await repository.studentsWithPaper(exam.id, exam.paper_version);
    const missing = students.filter((studentId) => !prepared.has(studentId));
    let firstDraw: typeof probe.questions | null = probe.questions;
    let notReady = false;
    const { batchSize } = this.deps.options;
    for (let index = 0; index < missing.length; index += batchSize) {
      const batch = missing.slice(index, index + batchSize);
      // Resolves false when the question bank can no longer fill a paper (exam not ready).
      const composedAll = await withTransaction(this.deps.db, async (trx) => {
        for (const studentId of batch) {
          const questions = firstDraw ?? (await composeAttemptPaper(trx, input))?.questions;
          firstDraw = null;
          if (!questions || questions.length === 0) return false;
          await createSnapshot(trx, {
            ...input,
            paperVersion: exam.paper_version,
            scope: 'STUDENT',
            studentId,
            source: 'PREWARM',
            questions,
          });
        }
        return true;
      });
      await repository.renewLease(runId, this.now());
      if (!composedAll) {
        notReady = true;
        break;
      }
    }

    const generated = (await repository.studentsWithPaper(exam.id, exam.paper_version)).size;
    return { expected: students.length, generated: Math.min(generated, students.length), notReady };
  }

  /** Copies every prepared paper to Redis, then verifies the keys are there. */
  private async cachePapers(
    exam: WarmableExam,
  ): Promise<{ cached: number; verified: number; total: number; payloadBytes: number }> {
    const repository = new ExamPaperCacheRepository(this.deps.db);
    const endsAt =
      exam.ends_at ??
      new Date((exam.starts_at ?? this.now()).getTime() + exam.duration_minutes * 60_000);
    const ttlSeconds = paperTtlSeconds(endsAt, this.now(), this.deps.ttl);
    let afterId: string | null = null;
    let cached = 0;
    let verified = 0;
    let total = 0;
    let payloadBytes = 0;
    for (;;) {
      const page = await repository.papersPage(exam.id, exam.paper_version, afterId, CACHE_PAGE);
      if (page.length === 0) break;
      afterId = page[page.length - 1]?.id ?? null;
      const entries = page.map((paper) => ({
        key: paperCacheKey({
          snapshotId: paper.id,
          examId: exam.id,
          paperVersion: exam.paper_version,
          scope: paper.scope,
          studentId: paper.student_id,
        }),
        value: { snapshotId: paper.id, content: paper.content },
        ttlSeconds,
      }));
      total += page.length;
      payloadBytes += page.reduce((sum, paper) => sum + paper.content_bytes, 0);
      cached += await this.deps.cache.setMany(entries);
      verified += await this.deps.cache.countExisting(entries.map((entry) => entry.key));
    }
    return { cached, verified, total, payloadBytes };
  }

  private evaluate(
    generated: { expected: number; generated: number; notReady: boolean },
    cache: { verified: number; total: number },
  ): PrewarmOutcome {
    // A COMMON paper is one entry for everyone; otherwise one entry per prepared student paper.
    const cachedPapers = Math.min(cache.verified, generated.generated);
    const failed = Math.max(0, generated.expected - cachedPapers);
    const base = {
      expected: generated.expected,
      generated: generated.generated,
      cached: cachedPapers,
      failed,
    };
    if (generated.notReady) {
      return { ...base, status: 'FAILED', failureReason: 'EXAM_NOT_READY' };
    }
    if (generated.generated < generated.expected) {
      return { ...base, status: 'INCOMPLETE', failureReason: 'PAPERS_MISSING' };
    }
    if (!this.deps.cache.enabled) {
      return { ...base, status: 'INCOMPLETE', failureReason: 'CACHE_DISABLED' };
    }
    if (cachedPapers < generated.generated) {
      return { ...base, status: 'INCOMPLETE', failureReason: 'CACHE_UNAVAILABLE' };
    }
    return { ...base, status: 'READY', failureReason: null };
  }

  /** Logs, audits and counts the outcome. Anything but READY is an alert for operations. */
  private async report(
    run: RunRow,
    outcome: PrewarmOutcome,
    durationMs: number,
    log: Logger,
  ): Promise<void> {
    const details = {
      expected: outcome.expected,
      generated: outcome.generated,
      cached: outcome.cached,
      failed: outcome.failed,
      failureReason: outcome.failureReason,
      attempt: run.attempt_count,
      durationMs,
    };
    this.deps.metrics.increment('oes_exam_cache_prewarm_runs_total', { status: outcome.status });
    if (outcome.status === 'READY') {
      log.info(details, 'exam paper cache READY');
    } else if (outcome.failureReason === 'CACHE_DISABLED') {
      log.warn(details, 'exam papers prepared in PostgreSQL; Redis cache is disabled');
    } else {
      // Alert: CloudWatch metric filter on this message (docs/caching.md "Alerts").
      log.error(details, 'exam paper pre-warm incomplete');
    }
    await this.deps.audit
      .record({
        action:
          outcome.status === 'READY' ? 'exam-cache.prewarm.ready' : 'exam-cache.prewarm.incomplete',
        outcome: outcome.status === 'READY' ? 'success' : 'failure',
        actor: SYSTEM_ACTOR,
        resource: { type: 'exam', id: run.exam_id },
        tenant: { organizationId: run.organization_id, schoolId: null },
        metadata: { paperVersion: run.paper_version, ...details },
      })
      .catch((error: unknown) => {
        log.error({ err: error }, 'pre-warm audit failed');
      });
  }

  // --- admin ------------------------------------------------------------------------------------

  private async examOf(principal: Principal, examId: string) {
    const organizationId = requireTenant(principal).organizationId;
    const exam = await new ExamPaperCacheRepository(this.deps.db).examInOrganization(
      organizationId,
      examId,
    );
    if (!exam) throw AppError.notFound('exam');
    return exam;
  }

  async readiness(principal: Principal, examId: string): Promise<CacheReadinessDto> {
    const exam = await this.examOf(principal, examId);
    const run = await new ExamPaperCacheRepository(this.deps.db).latestRun(exam.id);
    const iso = (value: Date | null | undefined) =>
      value && value.getFullYear() < 9999 ? value.toISOString() : null;
    return {
      examId: exam.id,
      paperVersion: exam.paper_version,
      cacheEnabled: this.deps.cache.enabled,
      status: run ? run.status : 'NOT_SCHEDULED',
      expectedPapers: run?.expected_papers ?? 0,
      generatedPapers: run?.generated_papers ?? 0,
      cachedPapers: run?.cached_papers ?? 0,
      failedPapers: run?.failed_papers ?? 0,
      payloadBytes: Number(run?.payload_bytes ?? 0),
      redisUsedMemoryBytes:
        run?.redis_used_memory_bytes == null ? null : Number(run.redis_used_memory_bytes),
      failureReason: run?.failure_reason ?? null,
      failures: run?.failures ?? [],
      attemptCount: run?.attempt_count ?? 0,
      startedAt: iso(run?.started_at),
      finishedAt: iso(run?.finished_at),
      durationMs: run?.duration_ms ?? null,
      nextAttemptAt: run && run.status !== 'READY' ? iso(run.next_attempt_at) : null,
      stale: run !== undefined && run.paper_version !== exam.paper_version,
    };
  }

  /** Queues a run of the exam's current paper version now (also resets its retry count). */
  async request(principal: Principal, examId: string): Promise<CacheReadinessDto> {
    const exam = await this.examOf(principal, examId);
    const now = this.now();
    const endsAt = exam.ends_at ?? exam.starts_at;
    if (!endsAt || endsAt.getTime() <= now.getTime()) {
      throw AppError.conflict('This exam has no upcoming window to prepare papers for.');
    }
    await new ExamPaperCacheRepository(this.deps.db).requestRun(exam, principal.userId, now);
    await this.deps.audit.record({
      action: 'exam-cache.prewarm.requested',
      outcome: 'success',
      resource: { type: 'exam', id: exam.id },
      metadata: { paperVersion: exam.paper_version },
    });
    return this.readiness(principal, examId);
  }

  /** This instance's cache counters and Redis health (operations dashboard). */
  async stats(): Promise<
    CacheStatsSnapshot & { health: Awaited<ReturnType<CacheService['healthCheck']>> }
  > {
    return { ...this.deps.cache.statsSnapshot(), health: await this.deps.cache.healthCheck() };
  }
}

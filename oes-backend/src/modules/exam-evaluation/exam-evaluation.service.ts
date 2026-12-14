import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';

import { CacheKeys, type CacheService } from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import { logEvent } from '../../observability/logger.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { runWithFields } from '../../observability/request-context.js';
import { levelKey } from '../exam-attempts/exam-attempts.rules.js';
import { readRulesSnapshot, type RulesSnapshot } from '../exam-attempts/rules-snapshot.js';
import {
  DEFAULT_RESULT_DOWNLOAD_ENABLED,
  DEFAULT_SCORING_CONFIG,
  RESULT_DOWNLOAD_SETTING,
  type ScoringConfig,
  scoringConfigSchema,
} from '../system-settings/index.js';

import {
  type AttemptFacts,
  ExamEvaluationRepository,
  type JobRow,
  type TemplateFacts,
} from './exam-evaluation.repository.js';
import {
  backoffMs,
  decidePass,
  decideQualification,
  DEFAULT_MAX_ATTEMPTS,
  EvaluationError,
  JOB_PRIORITY,
  nextLevelOf,
  overallThreshold,
  RANKING_DEBOUNCE_MS,
  rankPopulation,
  scoreAttempt,
  STUCK_JOB_MS,
} from './exam-evaluation.rules.js';
import { renderResultPdf, type ResultFile } from './student-result.pdf.js';
import {
  type NextLevelInvitation,
  qualificationView,
  reattemptLeft,
  sectionViews,
  type StudentResultView,
} from './student-result.rules.js';

/**
 * Exam evaluation (docs/exam-evaluation-api.md): the worker side (jobs, scoring, ranking), the
 * admin side (status, retry, ranking, publication, re-evaluation) and the student's result.
 * Nothing here runs inside a student's submit request: `finalizeExamAttempt` only queues a job.
 */

const SYSTEM_ACTOR = { type: 'system' as const, id: null };

export interface Logger {
  error(object: unknown, message: string): void;
  warn?(object: unknown, message: string): void;
  info?(object: unknown, message: string): void;
}

export interface EvaluationDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly logger?: Logger;
  /**
   * Next-level eligibility (docs/level-eligibility-api.md): told after results are published, a
   * re-evaluation changes a qualification, or a ranking run finishes.
   */
  readonly levels?: {
    processExamResults(examId: string): Promise<unknown>;
    reconcileAttempt(attemptId: string): Promise<void>;
    reconcileExam(examId: string): Promise<void>;
    /** The student's invitation for a level (the result's "next exam available"). */
    invitationForLevel?(
      userId: string,
      sequence: number,
    ): Promise<{ kind: 'ELIGIBLE' } | { kind: 'NOT_ELIGIBLE'; reason: string; message: string }>;
  };
  /**
   * Personalised improvement plans (docs/improvement-plan-api.md): told at the same three points.
   * Calls happen after commit; failures are logged and retried by the plan sweep.
   */
  readonly improvementPlans?: {
    processExamResults(examId: string): Promise<unknown>;
    reconcileAttempt(attemptId: string): Promise<void>;
    reconcileExam(examId: string): Promise<void>;
  };
  /** Organization settings (whether students may download their result). */
  readonly settings?: TenantSettingsProvider;
  /** Time zone of dates printed in the result PDF. */
  readonly timeZone?: string;
  /**
   * Cache to invalidate after results change (docs/caching.md): the exam's leaderboard entries
   * and its organization's dashboard aggregates. Invalidated after commit only.
   */
  readonly cache?: CacheService;
  /** Test seam: the clock. */
  readonly now?: () => Date;
}

/** Queues the first evaluation of a finalized attempt; called inside the finalize transaction. */
export async function enqueueEvaluationJob(
  trx: DbExecutor,
  input: { organizationId: string; attemptId: string; examId: string },
): Promise<boolean> {
  const repository = new ExamEvaluationRepository(trx);
  const queued = await repository.enqueueJob({
    ...input,
    answerKeyVersion: await repository.answerKeyVersionOf(input.examId),
    kind: 'INITIAL',
    priority: JOB_PRIORITY.INITIAL,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
  });
  if (queued) {
    logEvent('evaluation.queued', 'Exam evaluation queued', {
      attemptId: input.attemptId,
      examId: input.examId,
      queueName: 'exam.evaluation',
    });
  }
  return queued;
}

/** The scoring configuration of a version: stored values over the defaults (a bad value is ignored). */
export function scoringConfigOf(stored: unknown, logger?: Logger): ScoringConfig {
  if (stored === null || stored === undefined) return DEFAULT_SCORING_CONFIG;
  const parsed = scoringConfigSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  logger?.warn?.(
    { issues: parsed.error.issues },
    'stored scoring configuration is invalid; defaults used',
  );
  return DEFAULT_SCORING_CONFIG;
}

export type JobOutcome = 'COMPLETED' | 'DUPLICATE' | 'CANCELLED' | 'LOST' | 'RETRYING' | 'FAILED';

export interface BatchResult {
  readonly claimed: number;
  readonly completed: number;
  readonly failed: number;
  readonly retrying: number;
}

export interface QueueStats {
  readonly queued: number;
  readonly processing: number;
  readonly retrying: number;
  readonly failed: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly oldestQueuedAgeSeconds: number | null;
  readonly avgProcessingMs: number | null;
}

export interface EvaluationStatusDto {
  readonly examId: string;
  readonly answerKeyVersion: number;
  readonly submittedAttempts: number;
  readonly evaluation: {
    readonly queued: number;
    readonly processing: number;
    readonly retrying: number;
    readonly failed: number;
    readonly completed: number;
  };
  readonly ranking: {
    readonly status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
    readonly computedAt: string | null;
    readonly population: number;
  } | null;
  readonly published: { readonly count: number; readonly publishedAt: string | null };
  readonly pendingPublication: number;
  readonly readyToPublish: boolean;
  readonly blockers: readonly string[];
  readonly reEvaluations: readonly {
    readonly reEvaluationId: string;
    readonly answerKeyVersion: number;
    readonly reason: string;
    readonly scope: 'ALL_ATTEMPTS' | 'AFFECTED_QUESTIONS';
    readonly status: string;
    readonly attemptsQueued: number;
    readonly completedCount: number;
    readonly failedCount: number;
    readonly requestedAt: string;
    readonly completedAt: string | null;
  }[];
  readonly failedJobs: readonly {
    readonly jobId: string;
    readonly attemptId: string;
    readonly errorCode: string | null;
    readonly errorMessage: string | null;
    readonly attempts: number;
    readonly lastAttemptAt: string | null;
  }[];
  readonly queue: QueueStats;
}

/** Kept for the controller's import; the published view is the only success answer now. */
export type StudentResultDto = StudentResultView;

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

/** The template facts of an attempt from its captured rules (null template: none to read). */
function templateFromSnapshot(snapshot: RulesSnapshot): TemplateFacts | undefined {
  if (snapshot.templateVersionId === null) return undefined;
  return {
    scoringConfig: snapshot.scoringConfig,
    overallPassPercentage: snapshot.overallPassPercentage,
    progression: snapshot.progression,
    sectionMinimums: new Map(
      snapshot.questionPool.sections.flatMap((section) =>
        section.minimumScore === null ? [] : [[section.position, section.minimumScore] as const],
      ),
    ),
  };
}

export class ExamEvaluationService {
  constructor(private readonly deps: EvaluationDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private audit(event: AuditInput): Promise<unknown> {
    return this.deps.audit.record(event);
  }

  // ==========================================================================================
  // Worker: jobs
  // ==========================================================================================

  /**
   * `processEvaluationBatch`: claims due jobs (skip locked, so several workers share the queue) and
   * evaluates them `concurrency` at a time, each in its own transaction: one failure never blocks
   * the rest. Resolves with what happened; `claimed === batchSize` means more may be waiting.
   */
  async processEvaluationBatch(
    options: { batchSize?: number; concurrency?: number; workerId?: string } = {},
  ): Promise<BatchResult> {
    const batchSize = options.batchSize ?? 25;
    const concurrency = Math.max(1, options.concurrency ?? 4);
    const workerId = options.workerId ?? `eval-${process.pid}-${randomUUID().slice(0, 8)}`;
    const jobs = await new ExamEvaluationRepository(this.deps.db).claimJobs(
      batchSize,
      workerId,
      this.deps.now ? this.deps.now() : null,
    );
    let completed = 0;
    let failed = 0;
    let retrying = 0;
    let next = 0;
    const lane = async () => {
      for (;;) {
        const index = next;
        next += 1;
        const job = jobs[index];
        if (!job) return;
        const outcome = await this.runJob(job, workerId);
        if (outcome === 'FAILED') failed += 1;
        else if (outcome === 'RETRYING') retrying += 1;
        else completed += 1;
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => lane()));
    return { claimed: jobs.length, completed, failed, retrying };
  }

  /** One claimed job, logged as part of the operation that queued it (same correlation id). */
  private runJob(job: JobRow, workerId: string): Promise<JobOutcome> {
    return runWithFields(
      {
        attemptId: job.attempt_id,
        examId: job.exam_id,
        jobId: job.id,
        retryCount: Math.max(0, job.attempts - 1),
        operation: 'evaluation.process',
      },
      async () => {
        const startedAt = performance.now();
        logEvent('evaluation.started', 'Exam evaluation started');
        const outcome = await this.runJobUntracked(job, workerId);
        getMetrics().observe(M.examEvaluationDuration, performance.now() - startedAt);
        logEvent(
          'evaluation.process',
          outcome === 'COMPLETED' ? 'Exam evaluation completed' : `Exam evaluation ${outcome}`,
          { outcome, durationMs: Math.round(performance.now() - startedAt) },
          outcome === 'FAILED' ? 'error' : outcome === 'RETRYING' ? 'warn' : 'info',
        );
        return outcome;
      },
    );
  }

  /** One claimed job: evaluate in a transaction, or record the failure (retry / dead letter). */
  private async runJobUntracked(job: JobRow, workerId: string): Promise<JobOutcome> {
    let outcome: JobOutcome;
    try {
      const done = await withTransaction(this.deps.db, (trx) =>
        this.evaluateJob(trx, job, workerId, this.now()),
      );
      outcome = done.outcome;
      if (done.qualification) {
        getMetrics().increment(M.examQualification, { result: done.qualification.toLowerCase() });
      }
    } catch (error) {
      return this.failJob(job, error);
    }
    // Counted after the commit, so every job that finished before this one is visible.
    if (job.re_evaluation_id && outcome !== 'LOST')
      await this.refreshReEvaluation(job.re_evaluation_id);
    // A re-evaluation can change whether the student qualified: the next-level eligibility follows.
    if (job.kind === 'RE_EVALUATION' && outcome === 'COMPLETED') {
      await this.deps.levels?.reconcileAttempt(job.attempt_id).catch((error: unknown) => {
        this.deps.logger?.error(
          { err: error, attemptId: job.attempt_id },
          'level eligibility failed',
        );
      });
      await this.deps.improvementPlans?.reconcileAttempt(job.attempt_id).catch((error: unknown) => {
        this.deps.logger?.error(
          { err: error, attemptId: job.attempt_id },
          'improvement plan failed',
        );
      });
    }
    return outcome;
  }

  /** Public for tests and for a manual run of one claimed job. */
  async evaluateJob(
    trx: DbExecutor,
    job: JobRow,
    workerId: string,
    now: Date,
  ): Promise<{ outcome: JobOutcome; qualification?: string }> {
    const repository = new ExamEvaluationRepository(trx);
    const locked = await repository.lockOwnJob(job.id, workerId);
    // Reclaimed by the stuck sweep (or already done): somebody else owns it now.
    if (!locked) return { outcome: 'LOST' };

    const attempt = await repository.attemptFacts(job.attempt_id);
    if (!attempt)
      throw new EvaluationError('ATTEMPT_NOT_FOUND', 'The attempt no longer exists.', false);
    // Only a finished attempt is evaluated: a running one is never touched.
    if (!['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED'].includes(attempt.status)) {
      await repository.completeJob(job.id, now, 'CANCELLED');
      return { outcome: 'CANCELLED' };
    }
    const existing = await repository.evaluationFor(attempt.id, job.answer_key_version);
    if (existing?.status === 'COMPLETED') {
      // The same delivery twice: the first one already stored the evaluation.
      await repository.completeJob(job.id, now);
      return { outcome: 'DUPLICATE' };
    }
    const questions = await repository.questionInputs(attempt.id);
    if (questions.length === 0) {
      // An attempt of an older exam that was never composed has nothing to score.
      await repository.completeJob(job.id, now, 'CANCELLED');
      return { outcome: 'CANCELLED' };
    }

    // The rules captured when the attempt started, not whatever the template says today.
    const snapshot = readRulesSnapshot(attempt.rules_snapshot);
    const template = snapshot
      ? templateFromSnapshot(snapshot)
      : await repository.template(attempt.template_version_id);
    const config = scoringConfigOf(template?.scoringConfig, this.deps.logger);
    const score = scoreAttempt(questions, config);
    if (score.maximumMarks <= 0) {
      throw new EvaluationError('NO_MARKS', 'The attempt has no scorable marks.', false);
    }
    const decision = decidePass(score, {
      overallPercentage: overallThreshold({
        templatePercentage: template?.overallPassPercentage ?? null,
        passMarks: attempt.pass_marks === null ? null : Number(attempt.pass_marks),
        totalMarks: Number(attempt.total_marks),
      }),
      sectionMinimumScores: template?.sectionMinimums ?? new Map(),
      sectionMinimumPercentage: config.sectionMinimumPercentage,
    });
    const qualification = decideQualification(
      decision.result,
      template?.progression ?? { type: 'NONE', value: null },
      null,
    );
    const nextLevel =
      qualification === 'QUALIFIED'
        ? nextLevelOf(
            config.qualification.nextLevel,
            await repository.levels(attempt.organization_id),
            attempt.level_sequence,
          )
        : null;

    const previous = await repository.activeEvaluation(attempt.id);
    const version = await repository.nextEvaluationVersion(attempt.id);
    await repository.storeEvaluation({
      attempt,
      answerKeyVersion: job.answer_key_version,
      evaluationVersion: version,
      score,
      questions,
      result: decision.result,
      qualification,
      nextLevel,
      config,
      now,
    });
    await repository.projectResult({ attempt, score, result: decision.result });

    if (previous) {
      const reEvaluation = job.re_evaluation_id
        ? await repository.reEvaluationById(job.re_evaluation_id)
        : undefined;
      await repository.insertAudit({
        attemptId: attempt.id,
        examId: attempt.exam_id,
        reEvaluationId: job.re_evaluation_id,
        oldVersion: previous.evaluation_version,
        newVersion: version,
        oldScore: previous.score,
        newScore: score.score,
        oldResult: previous.result,
        newResult: decision.result,
        oldQualification: previous.qualification_status,
        newQualification: qualification,
        answerKeyVersion: job.answer_key_version,
        reason: reEvaluation?.reason ?? 'Re-evaluated',
        performedBy: reEvaluation?.requested_by ?? null,
      });
    }
    await repository.completeJob(job.id, now);
    return { outcome: 'COMPLETED', qualification };
  }

  /**
   * A job that threw: retry with exponential backoff, or FAILED (dead letter) once the attempts are
   * used up or the error cannot be fixed by retrying. The student's result is never touched: a
   * technical failure is not a fail.
   */
  private async failJob(job: JobRow, error: unknown): Promise<JobOutcome> {
    const failure =
      error instanceof EvaluationError
        ? error
        : new EvaluationError(
            'EVALUATION_ERROR',
            error instanceof Error ? error.message : 'Evaluation failed.',
          );
    const now = this.now();
    const repository = new ExamEvaluationRepository(this.deps.db);
    let status: 'RETRYING' | 'FAILED';
    try {
      status = await repository.failJob(job.id, {
        code: failure.code,
        message: failure.message,
        retryAt: failure.retryable ? new Date(now.getTime() + backoffMs(job.attempts)) : null,
        now,
      });
    } catch (secondary) {
      this.deps.logger?.error({ err: secondary, jobId: job.id }, 'evaluation job state not saved');
      return 'RETRYING';
    }
    if (status === 'FAILED') {
      this.deps.logger?.error(
        { err: error, jobId: job.id, attemptId: job.attempt_id, code: failure.code },
        'exam evaluation job moved to the dead-letter state',
      );
      await this.audit({
        action: 'exam-evaluation.job.failed',
        outcome: 'failure',
        actor: SYSTEM_ACTOR,
        resource: { type: 'exam-attempt', id: job.attempt_id },
        metadata: {
          jobId: job.id,
          examId: job.exam_id,
          errorCode: failure.code,
          attempts: job.attempts,
          answerKeyVersion: job.answer_key_version,
        },
      }).catch(() => undefined);
      if (job.re_evaluation_id) {
        await this.refreshReEvaluation(job.re_evaluation_id);
      }
    }
    return status;
  }

  /**
   * Recomputes a re-evaluation's counters from its jobs under a lock on its row, so concurrent
   * workers never write stale counts, and audits it once when it finishes.
   */
  private async refreshReEvaluation(id: string): Promise<void> {
    const state = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamEvaluationRepository(trx);
      await repository.lockReEvaluation(id);
      return repository.refreshReEvaluation(id);
    });
    if (state?.finished) await this.auditReEvaluationFinished(id);
  }

  private async auditReEvaluationFinished(id: string): Promise<void> {
    const row = await new ExamEvaluationRepository(this.deps.db).reEvaluationById(id);
    if (!row) return;
    await this.audit({
      action: 'exam-evaluation.re-evaluation.completed',
      outcome: 'success',
      actor: SYSTEM_ACTOR,
      resource: { type: 'exam', id: row.exam_id },
      metadata: { reEvaluationId: id, answerKeyVersion: row.answer_key_version },
    }).catch(() => undefined);
  }

  /**
   * `processExpiredEvaluationJobs`: jobs a vanished worker left PROCESSING go back to the queue
   * (or to FAILED when out of attempts), and a ranking run that never finished is failed.
   */
  async processExpiredEvaluationJobs(): Promise<{ reclaimed: number; staleRankingRuns: number }> {
    const repository = new ExamEvaluationRepository(this.deps.db);
    const now = this.now();
    const cutoff = new Date(now.getTime() - STUCK_JOB_MS);
    return {
      reclaimed: await repository.reclaimStuck(cutoff),
      staleRankingRuns: await repository.failStaleRankingRuns(cutoff),
    };
  }

  /** Monitoring numbers of the queue (organization-wide or global). */
  async queueStats(
    organizationId: string | null = null,
    examId: string | null = null,
  ): Promise<QueueStats> {
    const repository = new ExamEvaluationRepository(this.deps.db);
    const now = this.now();
    const [counts, timings] = await Promise.all([
      repository.jobCounts(examId, organizationId),
      repository.queueTimings(organizationId, now),
    ]);
    const stats: QueueStats = {
      queued: counts.QUEUED ?? 0,
      processing: counts.PROCESSING ?? 0,
      retrying: counts.RETRYING ?? 0,
      failed: counts.FAILED ?? 0,
      completed: counts.COMPLETED ?? 0,
      cancelled: counts.CANCELLED ?? 0,
      oldestQueuedAgeSeconds: timings.oldestQueuedAt
        ? Math.max(0, Math.round((now.getTime() - timings.oldestQueuedAt.getTime()) / 1000))
        : null,
      avgProcessingMs: timings.avgProcessingMs,
    };
    if (stats.failed > 0 || (stats.oldestQueuedAgeSeconds ?? 0) > 600) {
      this.deps.logger?.warn?.(stats, 'exam evaluation queue needs attention');
    }
    return stats;
  }

  // ==========================================================================================
  // Worker: rankings
  // ==========================================================================================

  /**
   * `processPendingRankings`: runs the ranking runs admins queued, then queues and runs one for
   * every exam whose evaluations are all finished and newer than its last ranking. A run only
   * executes when no evaluation job of the exam is unfinished, so rank and percentile always see
   * the whole population.
   */
  async processPendingRankings(
    options: { debounceMs?: number; max?: number } = {},
  ): Promise<{ runs: number }> {
    const repository = new ExamEvaluationRepository(this.deps.db);
    const debounceMs = options.debounceMs ?? RANKING_DEBOUNCE_MS;
    const max = options.max ?? 20;
    let runs = 0;
    // Queue a run for every exam that needs one (a page at a time), run what is queued, and look
    // again until nothing is left or the budget of this call is used.
    for (;;) {
      const exams = await repository.examsNeedingRanking(this.now(), debounceMs);
      for (const exam of exams) {
        await repository.createRankingRun({
          organizationId: exam.organization_id,
          examId: exam.id,
          triggeredBy: 'SYSTEM',
          requestedBy: null,
        });
      }
      let executed = 0;
      while (runs < max) {
        const run = await repository.claimRankingRun(this.now());
        if (!run) break;
        await this.executeRankingRun(run.id, run.exam_id);
        runs += 1;
        executed += 1;
      }
      if (executed === 0 || runs >= max) break;
    }
    return { runs };
  }

  /** `calculateExamRankings`: queues a run for the exam and executes it now (tests, admin tooling). */
  async calculateExamRankings(
    examId: string,
  ): Promise<{ status: 'COMPLETED' | 'FAILED' | 'WAITING'; population: number }> {
    const repository = new ExamEvaluationRepository(this.deps.db);
    const exam = await repository.examOf(examId);
    if (!exam) throw AppError.notFound('Exam');
    if ((await repository.unfinishedJobs(examId)) > 0) return { status: 'WAITING', population: 0 };
    await repository.createRankingRun({
      organizationId: exam.organization_id,
      examId,
      triggeredBy: 'SYSTEM',
      requestedBy: null,
    });
    const run = await repository.claimRankingRun(this.now(), examId);
    if (!run) return { status: 'WAITING', population: 0 };
    return this.executeRankingRun(run.id, run.exam_id);
  }

  private async executeRankingRun(runId: string, examId: string) {
    const repository = new ExamEvaluationRepository(this.deps.db);
    try {
      const population = await withTransaction(this.deps.db, async (trx) => {
        const inner = new ExamEvaluationRepository(trx);
        await inner.advisoryLock(`exam-ranking:${examId}`);
        if ((await inner.unfinishedJobs(examId)) > 0) {
          throw new EvaluationError(
            'EVALUATION_IN_PROGRESS',
            'Evaluations of this exam are still in progress.',
            false,
          );
        }
        const exam = await inner.examOf(examId);
        if (!exam) throw new EvaluationError('EXAM_NOT_FOUND', 'The exam no longer exists.', false);
        const template = await inner.template(exam.template_version_id);
        const config = scoringConfigOf(template?.scoringConfig, this.deps.logger);
        const rows = await inner.population(examId);
        const ranked = rankPopulation(rows, config.tieBreakers);
        const byId = new Map(rows.map((row) => [row.evaluationId, row]));
        const now = this.now();
        await inner.replaceRankings(
          examId,
          runId,
          now,
          ranked.map((item) => ({
            evaluationId: item.evaluationId,
            categoryId: byId.get(item.evaluationId)?.categoryId ?? null,
            schoolId: byId.get(item.evaluationId)?.schoolId ?? null,
            overallRank: item.overallRank,
            overallTotal: item.overallTotal,
            categoryRank: item.categoryRank,
            categoryTotal: item.categoryTotal,
            schoolRank: item.schoolRank,
            schoolTotal: item.schoolTotal,
            percentile: item.percentile,
          })),
        );
        // Rank and percentile progression is decided now that the ranking exists.
        const progression = template?.progression ?? { type: 'NONE' as const, value: null };
        if (progression.type !== 'NONE' && rows.length > 0) {
          const attempt = await inner.attemptFacts(rows[0]?.attemptId ?? '');
          const levels = attempt ? await inner.levels(attempt.organization_id) : [];
          const sequence = attempt?.level_sequence ?? 0;
          await inner.setQualifications(
            ranked.map((item) => {
              const row = byId.get(item.evaluationId);
              const result = row?.result ?? 'FAIL';
              const qualification = decideQualification(result, progression, {
                overallRank: item.overallRank,
                percentile: item.percentile,
              });
              return {
                evaluationId: item.evaluationId,
                qualification,
                nextLevel:
                  qualification === 'QUALIFIED'
                    ? nextLevelOf(config.qualification.nextLevel, levels, sequence)
                    : null,
              };
            }),
          );
        }
        return rows.length;
      });
      await repository.finishRankingRun(runId, {
        status: 'COMPLETED',
        population,
        now: this.now(),
      });
      await this.invalidateResults(examId);
      await this.audit({
        action: 'exam-evaluation.ranking.completed',
        outcome: 'success',
        actor: SYSTEM_ACTOR,
        resource: { type: 'exam', id: examId },
        metadata: { runId, population },
      }).catch(() => undefined);
      // Rank and percentile based qualification is final now: the eligibility follows it.
      await this.deps.levels?.reconcileExam(examId).catch((error: unknown) => {
        this.deps.logger?.error({ err: error, examId }, 'level eligibility failed');
      });
      await this.deps.improvementPlans?.reconcileExam(examId).catch((error: unknown) => {
        this.deps.logger?.error({ err: error, examId }, 'improvement plan failed');
      });
      return { status: 'COMPLETED' as const, population };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Ranking failed.';
      this.deps.logger?.error({ err: error, runId, examId }, 'exam ranking run failed');
      await repository
        .finishRankingRun(runId, {
          status: 'FAILED',
          population: 0,
          error: message,
          now: this.now(),
        })
        .catch(() => undefined);
      return { status: 'FAILED' as const, population: 0 };
    }
  }

  // ==========================================================================================
  // Admin
  // ==========================================================================================

  private async examIn(principal: Principal, examId: string) {
    const organizationId = requireTenant(principal).organizationId;
    const exam = await new ExamEvaluationRepository(this.deps.db).examOf(examId);
    if (!exam || exam.organization_id !== organizationId) throw AppError.notFound('Exam');
    return { exam, organizationId };
  }

  /** Why results cannot be published yet; empty means ready. */
  private async blockersOf(examId: string, repository: ExamEvaluationRepository) {
    const [counts, coverage, lastRanking, latestEvaluation, latestRun, populationChange] =
      await Promise.all([
        repository.jobCounts(examId, null),
        repository.coverage(examId),
        repository.lastCompletedRanking(examId),
        repository.latestEvaluationAt(examId),
        repository.latestRankingRun(examId),
        repository.latestPopulationChangeAt(examId),
      ]);
    const unfinished = (counts.QUEUED ?? 0) + (counts.PROCESSING ?? 0) + (counts.RETRYING ?? 0);
    const failed = counts.FAILED ?? 0;
    const blockers: string[] = [];
    if (coverage.finished === 0) blockers.push('There are no submitted attempts to publish.');
    if (unfinished > 0) blockers.push(`${unfinished} evaluations are still in progress.`);
    if (failed > 0) blockers.push(`${failed} evaluations failed and need attention.`);
    const missing = coverage.finished - coverage.evaluated;
    if (missing > 0 && unfinished === 0 && failed === 0) {
      blockers.push(`${missing} submitted attempts have no evaluation.`);
    }
    const rankingRunning = latestRun?.status === 'QUEUED' || latestRun?.status === 'RUNNING';
    // A review decision that withheld, disqualified or re-admitted a result changes the ranking
    // population (docs/result-review-api.md), so it makes the last ranking stale as well.
    const changedAfterRanking = (at: Date | null) =>
      at !== null && lastRanking?.started_at != null && at > lastRanking.started_at;
    if (coverage.evaluated > 0 && rankingRunning) {
      blockers.push('The rankings are being calculated. Publish once they are complete.');
    } else if (
      coverage.evaluated > 0 &&
      (!lastRanking ||
        changedAfterRanking(latestEvaluation) ||
        changedAfterRanking(populationChange))
    ) {
      blockers.push('The rankings must be calculated again before publishing.');
    }
    return { blockers, counts, coverage, lastRanking };
  }

  /**
   * The exam-wide reasons results cannot be published (evaluation, ranking), read with `db` (the
   * caller's transaction, under its exam lock). Used by result publication
   * (docs/result-review-api.md), which adds the review reasons of the scope.
   */
  async publicationBlockers(db: DbExecutor, examId: string): Promise<string[]> {
    return (await this.blockersOf(examId, new ExamEvaluationRepository(db))).blockers;
  }

  /**
   * Queues a SYSTEM ranking run (e.g. after a review decision changed the population). Returns
   * false when a run is already queued or running: that one reads the population when it runs.
   */
  async queueSystemRanking(
    db: DbExecutor,
    input: { organizationId: string; examId: string; requestedBy: string | null },
  ): Promise<boolean> {
    const id = await new ExamEvaluationRepository(db).createRankingRun({
      ...input,
      triggeredBy: 'SYSTEM',
    });
    return id !== undefined;
  }

  /**
   * After results were published (committed): drops dependent caches, then creates next-level
   * eligibility and improvement plans. Each step is idempotent and has its own sweep, so a
   * failure here is logged and retried there; it never undoes the publication.
   */
  async resultsPublished(examId: string): Promise<void> {
    await this.invalidateResults(examId).catch((error: unknown) => {
      this.deps.logger?.error({ err: error, examId }, 'result cache invalidation failed');
    });
    // Qualified students become eligible for the next level once the results are official
    // (docs/level-eligibility-api.md). A failure is retried by the eligibility sweep.
    await this.deps.levels?.processExamResults(examId).catch((error: unknown) => {
      this.deps.logger?.error({ err: error, examId }, 'level eligibility failed');
    });
    await this.deps.improvementPlans?.processExamResults(examId).catch((error: unknown) => {
      this.deps.logger?.error({ err: error, examId }, 'improvement plan failed');
    });
  }

  async status(principal: Principal, examId: string): Promise<EvaluationStatusDto> {
    const { exam, organizationId } = await this.examIn(principal, examId);
    const repository = new ExamEvaluationRepository(this.deps.db);
    const [readiness, run, publishedAt, reEvaluations, failedJobs, queue] = await Promise.all([
      this.blockersOf(examId, repository),
      repository.latestRankingRun(examId),
      repository.lastPublishedAt(examId),
      repository.recentReEvaluations(examId),
      repository.failedJobs(examId),
      this.queueStats(organizationId, examId),
    ]);
    const counts = readiness.counts;
    return {
      examId,
      answerKeyVersion: exam.answer_key_version,
      submittedAttempts: readiness.coverage.finished,
      evaluation: {
        queued: counts.QUEUED ?? 0,
        processing: counts.PROCESSING ?? 0,
        retrying: counts.RETRYING ?? 0,
        failed: counts.FAILED ?? 0,
        completed: counts.COMPLETED ?? 0,
      },
      ranking: run
        ? {
            status: run.status,
            computedAt: iso(run.completed_at),
            population: run.population,
          }
        : null,
      published: { count: readiness.coverage.published, publishedAt: iso(publishedAt) },
      pendingPublication: readiness.coverage.provisional,
      readyToPublish: readiness.blockers.length === 0,
      blockers: readiness.blockers,
      reEvaluations: reEvaluations.map((item) => ({
        reEvaluationId: item.id,
        answerKeyVersion: item.answer_key_version,
        reason: item.reason,
        scope: item.scope,
        status: item.status,
        attemptsQueued: item.attempts_queued,
        completedCount: item.completed_count,
        failedCount: item.failed_count,
        requestedAt: item.requested_at.toISOString(),
        completedAt: iso(item.completed_at),
      })),
      failedJobs: failedJobs.map((job) => ({
        jobId: job.id,
        attemptId: job.attempt_id,
        errorCode: job.last_error_code,
        errorMessage: job.last_error_message,
        attempts: job.attempts,
        lastAttemptAt: iso(job.last_attempt_at),
      })),
      queue,
    };
  }

  async retryFailed(principal: Principal, examId: string): Promise<{ retried: number }> {
    await this.examIn(principal, examId);
    const repository = new ExamEvaluationRepository(this.deps.db);
    const retried = await repository.retryFailed(examId);
    // Re-evaluation counters follow their jobs.
    const open = await repository.recentReEvaluations(examId, 20);
    for (const item of open) await this.refreshReEvaluation(item.id);
    await this.audit({
      action: 'exam-evaluation.jobs.retry-failed',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: { retried },
    });
    return { retried };
  }

  async queueRanking(
    principal: Principal,
    examId: string,
  ): Promise<{ rankingRunId: string; status: 'QUEUED' }> {
    const { exam } = await this.examIn(principal, examId);
    const repository = new ExamEvaluationRepository(this.deps.db);
    if ((await repository.unfinishedJobs(examId)) > 0) throw new AppError('EVALUATION_IN_PROGRESS');
    const id = await repository.createRankingRun({
      organizationId: exam.organization_id,
      examId,
      triggeredBy: 'ADMIN',
      requestedBy: principal.userId,
    });
    if (!id)
      throw new AppError('EVALUATION_IN_PROGRESS', { message: 'A ranking run is already queued.' });
    await this.audit({
      action: 'exam-evaluation.ranking.requested',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: { rankingRunId: id },
    });
    return { rankingRunId: id, status: 'QUEUED' };
  }

  /**
   * Drops cached leaderboard and dashboard entries that depend on this exam's results. Runs after
   * the transaction committed; a cache failure is logged by the cache and never undoes the work.
   */
  private async invalidateResults(examId: string): Promise<void> {
    const { cache } = this.deps;
    if (!cache?.enabled) return;
    await cache.deleteByPattern(CacheKeys.leaderboardPattern(examId));
    const exam = await this.deps.db
      .selectFrom('exams')
      .select('organization_id')
      .where('id', '=', examId)
      .executeTakeFirst();
    if (exam)
      await cache.deleteByPattern(CacheKeys.dashboardOrganizationPattern(exam.organization_id));
  }

  async reEvaluate(
    principal: Principal,
    examId: string,
    body: {
      answerKeyVersion: number;
      reason: string;
      scope: 'ALL_ATTEMPTS' | 'AFFECTED_QUESTIONS';
      questionIds?: string[] | undefined;
    },
  ): Promise<{
    reEvaluationJobId: string;
    examId: string;
    attemptsQueued: number;
    answerKeyVersion: number;
    status: 'QUEUED' | 'COMPLETED';
  }> {
    const { organizationId } = await this.examIn(principal, examId);
    if (
      body.scope === 'AFFECTED_QUESTIONS' &&
      (!body.questionIds || body.questionIds.length === 0)
    ) {
      throw AppError.validation([
        { field: 'questionIds', issue: 'List the questions whose answer key changed.' },
      ]);
    }
    const questionIds = body.scope === 'AFFECTED_QUESTIONS' ? (body.questionIds ?? []) : null;
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamEvaluationRepository(trx);
      const exam = await repository.lockExam(examId);
      if (!exam) throw AppError.notFound('Exam');
      if (body.answerKeyVersion !== exam.answer_key_version + 1) {
        throw new AppError('ANSWER_KEY_VERSION_CONFLICT', {
          details: [
            {
              field: 'answerKeyVersion',
              issue: `The next answer key version is ${exam.answer_key_version + 1}.`,
            },
          ],
        });
      }
      if (await repository.openReEvaluation(examId))
        throw new AppError('RE_EVALUATION_IN_PROGRESS');
      const id = await repository.insertReEvaluation({
        organizationId,
        examId,
        answerKeyVersion: body.answerKeyVersion,
        reason: body.reason,
        scope: body.scope,
        questionIds,
        requestedBy: principal.userId,
      });
      await repository.bumpAnswerKeyVersion(examId, body.answerKeyVersion);
      const attemptsQueued = await repository.queueReEvaluationJobs({
        examId,
        answerKeyVersion: body.answerKeyVersion,
        reEvaluationId: id,
        questionIds,
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
      });
      return { id, attemptsQueued };
    });
    await this.audit({
      action: 'exam-evaluation.re-evaluation.requested',
      outcome: 'success',
      resource: { type: 'exam', id: examId },
      metadata: {
        reEvaluationId: outcome.id,
        answerKeyVersion: body.answerKeyVersion,
        reason: body.reason,
        scope: body.scope,
        attemptsQueued: outcome.attemptsQueued,
        ...(questionIds ? { questionIds } : {}),
      },
    });
    return {
      reEvaluationJobId: outcome.id,
      examId,
      attemptsQueued: outcome.attemptsQueued,
      answerKeyVersion: body.answerKeyVersion,
      status: outcome.attemptsQueued === 0 ? 'COMPLETED' : 'QUEUED',
    };
  }

  // ==========================================================================================
  // Student
  // ==========================================================================================

  /**
   * The student's published result. Anything not PUBLISHED (queued, evaluating, evaluated but not
   * published, withheld, dead-lettered) is one answer: 409 RESULT_NOT_PUBLISHED, without a value.
   */
  async result(principal: Principal, attemptId: string): Promise<StudentResultView> {
    return (await this.publishedView(principal, attemptId)).view;
  }

  /** The section analysis alone (`/result/sections`), under the same checks as the result. */
  async resultSections(
    principal: Principal,
    attemptId: string,
  ): Promise<{ attemptId: string; sections: StudentResultView['sections'] }> {
    const { view } = await this.publishedView(principal, attemptId);
    return { attemptId, sections: view.sections };
  }

  /** The official PDF of the published result; 409 when the organization turned downloads off. */
  async resultDownload(principal: Principal, attemptId: string): Promise<ResultFile> {
    const { view, organizationName } = await this.publishedView(principal, attemptId);
    if (!view.download.available) throw new AppError('RESULT_DOWNLOAD_UNAVAILABLE');
    return renderResultPdf(view, organizationName, this.deps.timeZone ?? 'Asia/Kolkata');
  }

  private async downloadEnabled(organizationId: string): Promise<boolean> {
    if (!this.deps.settings) return DEFAULT_RESULT_DOWNLOAD_ENABLED;
    const stored = await this.deps.settings.get(
      { organizationId },
      RESULT_DOWNLOAD_SETTING.key,
      RESULT_DOWNLOAD_SETTING.schema,
    );
    return stored ?? DEFAULT_RESULT_DOWNLOAD_ENABLED;
  }

  private async publishedView(
    principal: Principal,
    attemptId: string,
  ): Promise<{ view: StudentResultView; organizationName: string }> {
    const repository = new ExamEvaluationRepository(this.deps.db);
    // Ownership first: another student's attempt is a 404, never a hint that it exists.
    const attempt = await repository.attemptOwned(attemptId, principal.userId);
    if (!attempt) throw new AppError('ATTEMPT_NOT_FOUND');
    if (!['SUBMITTED', 'AUTO_SUBMITTED', 'FORCED_SUBMITTED'].includes(attempt.status)) {
      throw new AppError('ATTEMPT_NOT_ACTIVE');
    }
    const published = await repository.publishedResult(attemptId);
    if (!published || published.results_status !== 'PUBLISHED') {
      throw new AppError('RESULT_NOT_PUBLISHED');
    }

    const [sections, statistics, downloadAvailable] = await Promise.all([
      repository.sectionsOf(published.evaluation_id),
      repository.sectionStatistics(published.exam_id),
      this.downloadEnabled(published.organization_id),
    ]);

    // The qualification decision is the finalized evaluation's; only its presentation is added.
    const stored = published.qualification_status;
    let nextLevel: { code: string; name: string } | null = null;
    let invitation: NextLevelInvitation = null;
    if (stored === 'QUALIFIED' && published.next_level_code) {
      const code = levelKey(published.next_level_code);
      const following = await repository.levelOfSequence(
        published.organization_id,
        published.level_sequence + 1,
      );
      const immediate = following !== undefined && levelKey(following.code) === code;
      nextLevel = { code, name: immediate ? following.name : levelLabel(code) };
      // Whether its exam is open is the level-eligibility module's answer (the Level 2 page's).
      // A failure there never hides the published result: availability is then just unknown.
      if (immediate && this.deps.levels?.invitationForLevel) {
        try {
          const answer = await this.deps.levels.invitationForLevel(
            principal.userId,
            following.sequence,
          );
          invitation =
            answer.kind === 'ELIGIBLE'
              ? { kind: 'ELIGIBLE' }
              : { kind: 'NOT_ELIGIBLE', reason: answer.reason, message: answer.message };
        } catch (error) {
          this.deps.logger?.warn?.(
            { err: error, attemptId },
            'next-level invitation lookup failed for a result view',
          );
        }
      }
    }
    const reattemptAvailable =
      stored === 'NOT_QUALIFIED' &&
      reattemptLeft({
        levelSequence: published.level_sequence,
        finishedAttempts: await repository.finishedAttemptCount(
          principal.userId,
          published.exam_id,
        ),
        maxAttempts: published.max_attempts,
        examStatus: published.exam_status,
        examEndsAt: published.exam_ends_at,
        now: this.now(),
      });
    const qualification = qualificationView({
      stored,
      nextLevel,
      invitation,
      reattemptAvailable,
    });

    const view: StudentResultView = {
      attemptId,
      exam: {
        examId: published.exam_id,
        name: published.exam_title,
        level: levelKey(published.level_code),
        levelName: published.level_name,
        examCycle: null,
      },
      student: { name: published.student_name, rollNumber: null },
      result: {
        totalMarks: Number(published.maximum_marks),
        marksObtained: Number(published.score),
        percentage: Number(published.percentage),
        percentile: published.percentile === null ? null : Number(published.percentile),
        overallRank: published.overall_rank,
        categoryRank: published.category_rank,
        schoolRank: published.school_rank,
        totals: {
          overall: published.overall_total,
          category: published.category_total,
          school: published.school_total,
        },
        outcome: published.result,
        status: qualification.status,
        publishedAt: iso(published.published_at),
        evaluationVersion: published.evaluation_version,
      },
      sections: sectionViews(
        sections.map((section) => ({
          position: section.section_position,
          name: section.section_name,
          maxMarks: Number(section.maximum_marks),
          marksObtained: Number(section.score),
          percentage: Number(section.percentage),
          correct: section.correct_count,
          incorrect: section.incorrect_count,
          unanswered: section.unanswered_count,
        })),
        statistics.map((item) => ({
          position: item.section_position,
          averageScore: Number(item.average_score),
          topScore: Number(item.top_score),
        })),
      ),
      qualification,
      download: { available: downloadAvailable },
    };
    return { view, organizationName: published.organization_name };
  }
}

/** "LEVEL_2" -> "Level 2", for a level that is not the immediate next one (rare override). */
function levelLabel(code: string): string {
  const words = code.split('_').filter((word) => word !== '');
  return words
    .map((word, index) => (index === 0 ? word.charAt(0) + word.slice(1).toLowerCase() : word))
    .join(' ');
}

export type { AttemptFacts, TemplateFacts };

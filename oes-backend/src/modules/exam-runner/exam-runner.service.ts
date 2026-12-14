import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { CacheService, CacheTtlPolicy } from '../../common/cache/index.js';
import { AppError, type ErrorCode } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  defaultRequirements,
  levelKey,
  mergeRequirements,
} from '../exam-attempts/exam-attempts.rules.js';
import { readRulesSnapshot } from '../exam-attempts/rules-snapshot.js';
import { recordConcurrentSessionEvent } from '../exams/index.js';
import {
  DEFAULT_RESUME_POLICY,
  EXAM_SYSTEM_REQUIREMENTS_SETTING,
  type ProctoringPolicy,
  type ResumePolicy,
  resumePolicySchema,
} from '../system-settings/index.js';

import { readPaperContent } from './exam-paper.js';
import {
  type AttemptRow,
  ExamRunnerRepository,
  type QuestionRow,
} from './exam-runner.repository.js';
import {
  type AnswerInput,
  answerView,
  decideVersion,
  MAX_PROCTOR_EVENTS,
  normalizeAnswer,
  optionLabel,
  paletteStatus,
  type QuestionType,
  remainingSeconds,
  sectionIdOf,
  SESSION_STALE_MS,
  type SessionOutcome,
  stateOf,
  type StoredAnswer,
  type StoredAnswerState,
  WARNING_THRESHOLDS_SECONDS,
} from './exam-runner.rules.js';
import type {
  AnswerBody,
  AnswerResultDto,
  AttemptQuestionsDto,
  AttemptStatusDto,
  DeviceInfo,
  ForceSubmitBody,
  ForceSubmitResultDto,
  NavigateResultDto,
  ProctorEventBatchBody,
  ProctorEventBatchResultDto,
  ProctorEventBody,
  ProctorEventResultDto,
  ResumeBody,
  ResumeResultDto,
  ReviewResultDto,
  SubmissionReceiptDto,
  SubmissionSummaryDto,
  SubmitBody,
  SubmitResultDto,
  SyncBody,
  SyncResultDto,
} from './exam-runner.schemas.js';
import type { SubmissionType } from './exam-runner.tables.js';
import type { PaperQuestionContent } from './exam-runner.tables.js';
import {
  finalizeExamAttempt,
  FINISHED_STATUSES,
  finishedStatusOf,
  recordAudit,
  type SubmissionView,
} from './exam-submission.js';
import {
  acceptsLateEvents,
  clampToAttempt,
  type IncomingEvent,
  planBatch,
  retentionUntil,
  sectionPositionOf,
} from './proctor-ingestion.js';
import { proctoringRetention, recordAttemptEvents } from './proctor-recording.js';
import { countsAsViolation, effectiveRules, standingOf, violationTypesOf } from './rule-engine.js';

/** The pause block of the runner payloads. */
const pausedOf = (attempt: AttemptRow) =>
  attempt.paused_at === null
    ? null
    : { since: attempt.paused_at.toISOString(), reason: attempt.pause_reason };

/** A browser event with where the student was when it happened. */
type IncomingContextEvent = IncomingEvent & {
  readonly questionId?: string | undefined;
  readonly sectionId?: string | undefined;
  readonly snapshotRef?: string | undefined;
};

const ATTEMPT_STATUS_VALUES = [
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
] as const;

export interface ExamRunnerDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  /** The organization time zone: the receipt email shows the submission time in it. */
  readonly timeZone: string;
  /** Exam paper cache (docs/caching.md); without it papers are read from PostgreSQL. */
  readonly cache?: CacheService;
  readonly cacheTtl?: CacheTtlPolicy;
  readonly now?: () => Date;
}

type Totals = AttemptQuestionsDto['totals'];

function submissionBlock(row: {
  id: string;
  receipt_number: string;
  submission_type: SubmissionType;
  submitted_at: Date;
  answered_count: number;
  unanswered_count: number;
  marked_count: number;
}) {
  return {
    submissionId: row.id,
    receiptNumber: row.receipt_number,
    submissionType: row.submission_type,
    submittedAt: row.submitted_at.toISOString(),
    answered: row.answered_count,
    unanswered: row.unanswered_count,
    markedForReview: row.marked_count,
  };
}

function totalsOf(rows: readonly QuestionRow[]): Totals {
  return {
    questions: rows.length,
    answered: rows.filter((row) => row.answered_at !== null).length,
    markedForReview: rows.filter((row) => row.is_marked_for_review === true).length,
    notVisited: rows.filter(
      (row) =>
        row.visited_at === null && row.answered_at === null && row.is_marked_for_review !== true,
    ).length,
  };
}

const statusOf = (row: QuestionRow) =>
  paletteStatus({
    visited: row.visited_at !== null,
    answered: row.answered_at !== null,
    marked: row.is_marked_for_review === true,
  });

/** Where a request comes from (stored with a session). */
export interface RequestOrigin {
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** Browser device hash (X-Device-Fingerprint), when the browser sent one. */
  readonly fingerprint: string | null;
}

/** The per-item failures a bulk sync reports instead of failing the whole request. */
const ITEM_FAILURES: readonly ErrorCode[] = [
  'INVALID_ANSWER',
  'QUESTION_NOT_FOUND',
  'SECTION_ACCESS_DENIED',
];

type AnswerOutcome =
  | {
      readonly kind: 'SAVED' | 'DUPLICATE';
      readonly serverVersion: number;
      readonly clientVersion: number;
      readonly savedAt: Date;
      readonly answer: { optionId: string } | { text: string } | null;
      readonly status: ReturnType<typeof statusOf>;
    }
  | { readonly kind: 'STALE'; readonly state: StoredAnswerState };

const staleDetails = (state: StoredAnswerState) => [
  { field: 'serverVersion', issue: String(state.answerVersion) },
  { field: 'clientVersion', issue: String(state.clientVersion ?? 0) },
  { field: 'answer', issue: JSON.stringify(answerView(state)) },
];

/** The attempt's resume limit: captured at start, or the default for an older attempt. */
function maxResumesOf(attempt: AttemptRow): number {
  return attempt.max_resumes ?? DEFAULT_RESUME_POLICY.maxResumes;
}

const finishedStatus = finishedStatusOf;

/**
 * The exam runner (docs/exam-runner-api.md). The server is the only authority on time, order,
 * navigation access, statuses and scoring. Every endpoint resolves the attempt through the
 * signed-in student, so another student's attempt is simply "not found"; an attempt past its
 * deadline is finalized (and evaluated) by whichever call touches it first.
 */
export class ExamRunnerService {
  constructor(private readonly deps: ExamRunnerDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /**
   * The navigation mode the attempt runs under: the one captured when it started, so a template
   * edited afterwards never changes a running exam (older attempts read the live template).
   */
  private async navigationOf(
    repository: ExamRunnerRepository,
    attempt: AttemptRow,
  ): Promise<'FREE' | 'SEQUENTIAL'> {
    const snapshot = readRulesSnapshot(attempt.rules_snapshot);
    if (snapshot) return snapshot.navigationMode === 'LOCKED_SEQUENTIAL' ? 'SEQUENTIAL' : 'FREE';
    return repository.navigationMode(attempt.template_version_id);
  }

  // --- shared -----------------------------------------------------------------------------------

  /** An attempt found past its deadline is finalized by the server (TIMEOUT, system actor). */
  private expire(trx: DbExecutor, attemptId: string, now: Date) {
    return finalizeExamAttempt(trx, {
      attemptId,
      submissionType: 'TIMEOUT',
      actor: { type: 'SYSTEM', id: null },
      now,
      timeZone: this.deps.timeZone,
    });
  }

  /**
   * Once an attempt has a session, only the active one may use it (a replaced window gets
   * SESSION_REPLACED); its requests are the heartbeat. An attempt without sessions (started
   * before answer recovery) is not enforced.
   */
  private async enforceSession(
    repository: ExamRunnerRepository,
    attempt: AttemptRow,
    sessionId: string | null,
    now: Date,
  ): Promise<void> {
    if (attempt.active_session_id === null) return;
    if (sessionId !== attempt.active_session_id) throw new AppError('SESSION_REPLACED');
    await repository.heartbeat(attempt.id, sessionId, now);
  }

  /** Reads the attempt; an attempt past its deadline is finalized first, then re-read. */
  private async read(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<AttemptRow> {
    const reader = new ExamRunnerRepository(this.deps.db);
    const attempt = await reader.findOwned(attemptId, principal.userId);
    if (!attempt) throw new AppError('ATTEMPT_NOT_FOUND');
    const now = this.now();
    if (stateOf(attempt.status, attempt.expires_at, now) !== 'EXPIRED') {
      if (attempt.status === 'IN_PROGRESS')
        await this.enforceSession(reader, attempt, sessionId, now);
      return attempt;
    }
    const finalized = await withTransaction(this.deps.db, (trx) =>
      this.expire(trx, attemptId, now),
    );
    if (finalized?.created) await recordAudit(this.deps.audit, finalized.audit);
    const fresh = await reader.findOwned(attemptId, principal.userId);
    if (!fresh) throw new AppError('ATTEMPT_NOT_FOUND');
    return fresh;
  }

  /**
   * Runs a write on a running attempt under a row lock, so an answer and a submit can never
   * interleave. An attempt past its deadline is finalized (committed) and the write refused.
   */
  private async write<T>(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
    work: (repository: ExamRunnerRepository, attempt: AttemptRow, now: Date) => Promise<T>,
    options: { enforceSession?: boolean; submittedCode?: ErrorCode; allowPaused?: boolean } = {},
  ): Promise<T> {
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamRunnerRepository(trx);
      const attempt = await repository.findOwned(attemptId, principal.userId, true);
      if (!attempt) return { kind: 'missing' as const };
      const state = stateOf(attempt.status, attempt.expires_at, now);
      if (state === 'EXPIRED') {
        const finalized = await this.expire(trx, attempt.id, now);
        return { kind: 'expired' as const, finalized };
      }
      if (state === 'SUBMITTED') return { kind: 'submitted' as const };
      if (state === 'INACTIVE') return { kind: 'inactive' as const };
      // A paused attempt takes no answers until a reviewer resumes it (reopening the page may).
      if (attempt.paused_at !== null && options.allowPaused !== true) {
        return { kind: 'paused' as const };
      }
      if (options.enforceSession !== false) {
        await this.enforceSession(repository, attempt, sessionId, now);
      }
      return { kind: 'ok' as const, value: await work(repository, attempt, now) };
    });
    switch (outcome.kind) {
      case 'missing':
        throw new AppError('ATTEMPT_NOT_FOUND');
      case 'expired':
        if (outcome.finalized?.created) await recordAudit(this.deps.audit, outcome.finalized.audit);
        throw new AppError('EXAM_TIME_EXPIRED');
      case 'submitted':
        throw new AppError(options.submittedCode ?? 'EXAM_ALREADY_SUBMITTED');
      case 'inactive':
        throw new AppError('ATTEMPT_NOT_ACTIVE');
      case 'paused':
        throw new AppError('ATTEMPT_PAUSED');
      case 'ok':
        return outcome.value;
    }
  }

  private static question(rows: readonly QuestionRow[], questionId: string): QuestionRow {
    const row = rows.find((candidate) => candidate.question_id === questionId);
    if (!row) throw new AppError('QUESTION_NOT_FOUND');
    return row;
  }

  /** Whether a question may be used now; `advance` means it opens the next section. */
  private static access(
    mode: 'FREE' | 'SEQUENTIAL',
    current: number,
    section: number,
  ): 'ok' | 'advance' {
    if (mode === 'FREE' || section === current) return 'ok';
    if (section === current + 1) return 'advance';
    throw new AppError('SECTION_ACCESS_DENIED');
  }

  // --- GET /questions -----------------------------------------------------------------------------

  async questions(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<AttemptQuestionsDto> {
    const attempt = await this.read(principal, attemptId, sessionId);
    const repository = new ExamRunnerRepository(this.deps.db);
    const now = this.now();
    const active = attempt.status === 'IN_PROGRESS';
    const [{ rows, paper }, mode, override] = await Promise.all([
      this.questionRows(repository, attempt, active, now),
      this.navigationOf(repository, attempt),
      this.deps.settings.get(
        { organizationId: attempt.organization_id, schoolId: attempt.school_id },
        EXAM_SYSTEM_REQUIREMENTS_SETTING.key,
        EXAM_SYSTEM_REQUIREMENTS_SETTING.schema,
      ),
    ]);
    const finished = active ? undefined : await repository.submissionOf(attempt.id);
<<<<<<< Updated upstream
=======
    const proctorPolicy = ExamRunnerService.proctoringPolicyOf(attempt);
    const violationCount = active
      ? (await repository.proctorCounts(attempt.id, violationTypesOf(effectiveRules(attempt))))
          .violations
      : 0;
>>>>>>> Stashed changes
    const requirements = mergeRequirements(
      defaultRequirements(attempt.proctoring_enabled),
      override,
    );
    const totals = totalsOf(rows);

    const sectionPositions = [...new Set(rows.map((row) => row.section_position))].sort(
      (a, b) => a - b,
    );
    const accessibleSection = (position: number) =>
      mode === 'FREE' || position === attempt.current_section_position;
    const sections = active
      ? sectionPositions.map((position) => {
          const inSection = rows.filter((row) => row.section_position === position);
          return {
            sectionId: sectionIdOf(position),
            name: inSection[0]?.section_name ?? `Section ${String(position)}`,
            order: position,
            questionCount: inSection.length,
            answeredCount: inSection.filter((row) => row.answered_at !== null).length,
            markedForReviewCount: inSection.filter((row) => row.is_marked_for_review === true)
              .length,
            accessible: accessibleSection(position),
          };
        })
      : [];

    let questions: AttemptQuestionsDto['questions'] = [];
    if (active) {
      const open = rows.filter((row) => accessibleSection(row.section_position));
      const options = paper
        ? open.flatMap((row) =>
            (paper.get(row.question_id)?.options ?? []).map((option, position) => ({
              id: option.optionId,
              question_id: row.question_id,
              position,
              label: option.text,
            })),
          )
        : await repository.options(open.map((row) => row.question_id));
      questions = rows.map((row, index) => {
        const accessible = accessibleSection(row.section_position);
        const own = accessible
          ? options.filter((option) => option.question_id === row.question_id)
          : [];
        const chosen = row.selected_option_ids?.[0];
        return {
          questionId: row.question_id,
          sectionId: sectionIdOf(row.section_position),
          questionNumber: index + 1,
          questionText: accessible ? row.stem : null,
          questionType: row.type as QuestionType,
          options: own.map((option, position) => ({
            optionId: option.id,
            label: optionLabel(position),
            text: option.label,
          })),
          answer:
            !accessible || row.answered_at === null
              ? null
              : chosen !== undefined
                ? { optionId: chosen }
                : row.answer_text !== null
                  ? { text: row.answer_text }
                  : null,
          serverVersion: accessible ? (row.answer_version ?? 0) : 0,
          clientVersion: accessible ? (row.client_version ?? 0) : 0,
          status: statusOf(row),
          markedForReview: row.is_marked_for_review === true,
          accessible,
        };
      });
    }

    const firstOpen = rows.find((row) => row.answered_at === null) ?? rows[0];
    const currentSection =
      mode === 'SEQUENTIAL' ? attempt.current_section_position : (firstOpen?.section_position ?? 1);
    return {
      attemptId: attempt.id,
      examId: attempt.exam_id,
      examName: attempt.exam_title,
      level: levelKey(attempt.level_code),
      studentName: attempt.student_name,
      status: active ? 'IN_PROGRESS' : finishedStatus(attempt.status),
      startedAt: attempt.started_at.toISOString(),
      expiresAt: attempt.expires_at.toISOString(),
      serverTime: now.toISOString(),
      remainingTimeSeconds: active ? remainingSeconds(attempt.expires_at, now) : 0,
      timerMode: 'OVERALL',
      navigationMode: mode,
      currentSectionId: active ? sectionIdOf(currentSection) : null,
      fullscreenRequired: requirements.fullscreen === 'REQUIRED',
      warningThresholdsSeconds: [...WARNING_THRESHOLDS_SECONDS],
      proctoring: {
        enabled: attempt.proctoring_enabled,
        policyEnabled: proctorPolicy.enabled,
        maxViolations: proctorPolicy.maxViolations,
        flagAfter: proctorPolicy.flagAfter,
        action: proctorPolicy.action,
        violationCount,
      },
      paused: active ? pausedOf(attempt) : null,
      resumeCount: attempt.resume_count,
      maxResumes: maxResumesOf(attempt),
      sessionId: attempt.active_session_id,
      submission: finished ? submissionBlock(finished) : null,
      totals,
      sections,
      questions,
    };
  }

  /**
   * The attempt's questions with their saved state. With a paper snapshot, the content (type,
   * stem, options) comes from the paper: Redis, else the stored snapshot. Attempts started before
   * snapshots existed, or a paper that cannot be read, use the live question tables as before.
   */
  private async questionRows(
    repository: ExamRunnerRepository,
    attempt: AttemptRow,
    active: boolean,
    now: Date,
  ): Promise<{ rows: QuestionRow[]; paper: Map<string, PaperQuestionContent> | null }> {
    if (!active || attempt.paper_snapshot_id === null || attempt.paper_version === null) {
      return { rows: await repository.questions(attempt.id), paper: null };
    }
    const [states, content] = await Promise.all([
      repository.questionStates(attempt.id),
      readPaperContent(
        { db: this.deps.db, cache: this.deps.cache, ttl: this.deps.cacheTtl },
        {
          snapshotId: attempt.paper_snapshot_id,
          examId: attempt.exam_id,
          paperVersion: attempt.paper_version,
          scope: attempt.paper_scope ?? 'STUDENT',
          studentId: attempt.paper_scope === 'COMMON' ? null : attempt.student_id,
        },
        attempt.expires_at,
        now,
      ),
    ]);
    const paper = new Map((content ?? []).map((item) => [item.questionId, item]));
    if (!states.every((row) => paper.has(row.question_id))) {
      return { rows: await repository.questions(attempt.id), paper: null };
    }
    const rows = states.map((row) => {
      const item = paper.get(row.question_id) as PaperQuestionContent;
      return { ...row, type: item.type, stem: item.stem };
    });
    return { rows, paper };
  }

  // --- GET /status ---------------------------------------------------------------------------------

  async status(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<AttemptStatusDto> {
    const attempt = await this.read(principal, attemptId, sessionId);
    const rows = await new ExamRunnerRepository(this.deps.db).questions(attempt.id);
    const now = this.now();
    const active = attempt.status === 'IN_PROGRESS';
    return {
      attemptId: attempt.id,
      status: active ? 'IN_PROGRESS' : finishedStatus(attempt.status),
      serverTime: now.toISOString(),
      remainingTimeSeconds: active ? remainingSeconds(attempt.expires_at, now) : 0,
      expiresAt: attempt.expires_at.toISOString(),
      submittedAt: attempt.submitted_at?.toISOString() ?? null,
      autoSubmitted: attempt.status === 'AUTO_SUBMITTED',
      paused: active ? pausedOf(attempt) : null,
      resumeCount: attempt.resume_count,
      maxResumes: maxResumesOf(attempt),
      totals: totalsOf(rows),
    };
  }

  // --- POST /navigate ------------------------------------------------------------------------------

  async navigate(
    principal: Principal,
    attemptId: string,
    questionId: string,
    sessionId: string | null,
  ): Promise<NavigateResultDto> {
    return this.write(principal, attemptId, sessionId, async (repository, attempt, now) => {
      const rows = await repository.questions(attempt.id);
      const row = ExamRunnerService.question(rows, questionId);
      const mode = await this.navigationOf(repository, attempt);
      const access = ExamRunnerService.access(
        mode,
        attempt.current_section_position,
        row.section_position,
      );
      if (access === 'advance')
        await repository.setCurrentSection(attempt.id, row.section_position);
      await repository.markVisited(attempt.id, questionId, now);
      await repository.touch(attempt.id, now);
      const current =
        mode === 'SEQUENTIAL'
          ? access === 'advance'
            ? row.section_position
            : attempt.current_section_position
          : row.section_position;
      return {
        questionId,
        status: paletteStatus({
          visited: true,
          answered: row.answered_at !== null,
          marked: row.is_marked_for_review === true,
        }),
        currentSectionId: sectionIdOf(current),
        sectionChanged: access === 'advance',
        serverTime: now.toISOString(),
        remainingTimeSeconds: remainingSeconds(attempt.expires_at, now),
      };
    });
  }

  // --- PUT /answers/:questionId --------------------------------------------------------------------

  /**
   * Validates, version-checks and stores one answer (inside the attempt's row lock). A stale
   * version or a repeat is reported, never thrown, so a bulk sync can carry on with the rest.
   */
  private async applyAnswer(
    repository: ExamRunnerRepository,
    attempt: AttemptRow,
    now: Date,
    context: {
      rows: readonly QuestionRow[];
      options: readonly { id: string; question_id: string }[];
      mode: 'FREE' | 'SEQUENTIAL';
    },
    input: { questionId: string; answer: AnswerInput; clientVersion: number | null },
  ): Promise<AnswerOutcome> {
    const row = ExamRunnerService.question(context.rows, input.questionId);
    if (
      ExamRunnerService.access(
        context.mode,
        attempt.current_section_position,
        row.section_position,
      ) === 'advance'
    ) {
      throw new AppError('SECTION_ACCESS_DENIED');
    }
    const stored: StoredAnswer | null = normalizeAnswer(
      row.type,
      context.options.filter((option) => option.question_id === input.questionId).map((o) => o.id),
      input.answer,
    );
    const state = await repository.answerState(attempt.id, input.questionId);
    const decision = decideVersion(input.clientVersion, stored, state);
    const marked = row.is_marked_for_review === true;
    if (decision === 'STALE' && state) return { kind: 'STALE', state };
    if (decision === 'DUPLICATE' && state) {
      return {
        kind: 'DUPLICATE',
        serverVersion: state.answerVersion,
        clientVersion: state.clientVersion ?? 0,
        savedAt: state.updatedAt ?? now,
        answer: answerView(state),
        status: paletteStatus({ visited: true, answered: state.answered, marked }),
      };
    }
    const saved = await repository.saveAnswer(
      attempt.id,
      input.questionId,
      stored,
      now,
      input.clientVersion,
    );
    await repository.markVisited(attempt.id, input.questionId, now);
    return {
      kind: 'SAVED',
      serverVersion: saved.serverVersion,
      clientVersion: saved.clientVersion,
      savedAt: saved.savedAt,
      answer: answerView({
        optionIds: stored?.optionIds ?? null,
        text: stored?.text ?? null,
        answered: stored !== null,
      }),
      status: paletteStatus({ visited: true, answered: stored !== null, marked }),
    };
  }

  async saveAnswer(
    principal: Principal,
    attemptId: string,
    questionId: string,
    body: AnswerBody,
    sessionId: string | null,
  ): Promise<AnswerResultDto> {
    return this.write(principal, attemptId, sessionId, async (repository, attempt, now) => {
      const rows = await repository.questions(attempt.id, questionId);
      const [options, mode] = await Promise.all([
        repository.options([questionId]),
        this.navigationOf(repository, attempt),
      ]);
      const outcome = await this.applyAnswer(
        repository,
        attempt,
        now,
        { rows, options, mode },
        { questionId, answer: body.answer, clientVersion: body.clientAnswerVersion ?? null },
      );
      if (outcome.kind === 'STALE') {
        throw new AppError('STALE_ANSWER_VERSION', { details: staleDetails(outcome.state) });
      }
      await repository.touch(attempt.id, now);
      return {
        attemptId: attempt.id,
        questionId,
        answer: outcome.answer,
        serverVersion: outcome.serverVersion,
        clientVersion: outcome.clientVersion,
        status: outcome.status,
        markedForReview: rows[0]?.is_marked_for_review === true,
        savedAt: outcome.savedAt.toISOString(),
        remainingTimeSeconds: remainingSeconds(attempt.expires_at, now),
      };
    });
  }

  // --- POST /answers/sync -------------------------------------------------------------------------

  /**
   * Bulk synchronization of the answers a browser queued while offline. Attempt-level problems
   * (expired, submitted, another window) reject the whole request; otherwise every answer is
   * judged on its own. Repeats are DUPLICATE and stale versions are reported, never applied.
   */
  async syncAnswers(
    principal: Principal,
    attemptId: string,
    body: SyncBody,
    sessionId: string | null,
  ): Promise<SyncResultDto> {
    return this.write(principal, attemptId, sessionId, async (repository, attempt, now) => {
      const [rows, mode] = await Promise.all([
        repository.questions(attempt.id),
        this.navigationOf(repository, attempt),
      ]);
      const known = new Set(rows.map((row) => row.question_id));
      const options = await repository.options(
        [...new Set(body.answers.map((item) => item.questionId))].filter((id) => known.has(id)),
      );
      const items = [...body.answers].sort((x, y) =>
        x.questionId === y.questionId
          ? x.clientVersion - y.clientVersion
          : x.questionId.localeCompare(y.questionId),
      );
      const synced: SyncResultDto['synced'] = [];
      const failed: SyncResultDto['failed'] = [];
      for (const item of items) {
        try {
          const outcome = await this.applyAnswer(
            repository,
            attempt,
            now,
            { rows, options, mode },
            { questionId: item.questionId, answer: item.answer, clientVersion: item.clientVersion },
          );
          if (outcome.kind === 'STALE') {
            failed.push({
              questionId: item.questionId,
              code: 'STALE_ANSWER_VERSION',
              message: new AppError('STALE_ANSWER_VERSION').message,
              serverVersion: outcome.state.answerVersion,
              clientVersion: outcome.state.clientVersion ?? 0,
              answer: answerView(outcome.state),
            });
          } else {
            synced.push({
              questionId: item.questionId,
              serverVersion: outcome.serverVersion,
              clientVersion: outcome.clientVersion,
              status: outcome.kind === 'SAVED' ? 'SYNCED' : 'DUPLICATE',
              answerStatus: outcome.status,
              savedAt: outcome.savedAt.toISOString(),
            });
          }
        } catch (error) {
          if (
            error instanceof AppError &&
            ITEM_FAILURES.includes(error.code) &&
            (error.code === 'INVALID_ANSWER' ||
              error.code === 'QUESTION_NOT_FOUND' ||
              error.code === 'SECTION_ACCESS_DENIED')
          ) {
            failed.push({ questionId: item.questionId, code: error.code, message: error.message });
          } else {
            throw error;
          }
        }
      }
      await repository.touch(attempt.id, now);
      return {
        synced,
        failed,
        remainingTimeSeconds: remainingSeconds(attempt.expires_at, now),
        serverTime: now.toISOString(),
      };
    });
  }

  // --- PATCH /questions/:questionId/review ---------------------------------------------------------

  async setReview(
    principal: Principal,
    attemptId: string,
    questionId: string,
    marked: boolean,
    sessionId: string | null,
  ): Promise<ReviewResultDto> {
    return this.write(principal, attemptId, sessionId, async (repository, attempt, now) => {
      const row = ExamRunnerService.question(
        await repository.questions(attempt.id, questionId),
        questionId,
      );
      const mode = await this.navigationOf(repository, attempt);
      if (
        ExamRunnerService.access(mode, attempt.current_section_position, row.section_position) ===
        'advance'
      ) {
        throw new AppError('SECTION_ACCESS_DENIED');
      }
      await repository.saveReview(attempt.id, questionId, marked);
      await repository.markVisited(attempt.id, questionId, now);
      await repository.touch(attempt.id, now);
      return {
        questionId,
        markedForReview: marked,
        status: paletteStatus({ visited: true, answered: row.answered_at !== null, marked }),
      };
    });
  }

  // --- POST /proctor-events ------------------------------------------------------------------------

<<<<<<< Updated upstream
  /** The proctoring policy captured when the attempt started (the default for an older attempt). */
  static proctoringPolicyOf(attempt: {
    proctoring_policy: Record<string, unknown> | null;
  }): ProctoringPolicy {
    const parsed = proctoringPolicySchema.safeParse(attempt.proctoring_policy ?? {});
    return parsed.success && attempt.proctoring_policy !== null
      ? parsed.data
      : DEFAULT_PROCTORING_POLICY;
=======
  /**
   * The student's own attempt, checked to be running in this browser session (the same checks
   * as every runner call); for modules that add to a running attempt (webcam monitoring).
   */
  async runningAttempt(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<AttemptRow> {
    const attempt = await this.read(principal, attemptId, sessionId);
    if (stateOf(attempt.status, attempt.expires_at, this.now()) !== 'ACTIVE') {
      throw new AppError('ATTEMPT_NOT_ACTIVE');
    }
    return attempt;
  }

  /**
   * The captured rules in the simple policy's terms, for the student's warnings (the policy
   * itself, or what the template's violation rules amount to; `maxViolations` 0 = no limit).
   */
  static proctoringPolicyOf(attempt: {
    proctoring_policy: Record<string, unknown> | null;
    violation_rules: Record<string, unknown> | null;
  }): ProctoringPolicy {
    return standingOf(effectiveRules(attempt));
>>>>>>> Stashed changes
  }

  /**
   * `recorded: false` when the event was dropped: the per-attempt cap was reached, or it repeats
   * the state of a continuing outage (a second disconnect, a reconnect without a disconnect).
   * `duplicate: true` when the browser retried an event (same `eventId`) the attempt already has:
   * nothing is written again. `attemptStatus: FORCED_SUBMITTED` when this event reached the
   * policy's maximum and the policy says FORCE_SUBMIT: the same finalization flow ends the exam,
   * in the same transaction. Every answer carries the server's violation count and the policy, so
   * the page can warn the student without counting by itself.
   */
  async recordProctorEvent(
    principal: Principal,
    attemptId: string,
    body: ProctorEventBody,
    sessionId: string | null,
  ): Promise<ProctorEventResultDto> {
    const attempt = await this.read(principal, attemptId, sessionId);
    const { eventType, eventId, occurredAt, metadata, questionId, sectionId, snapshotRef } = body;
    const batch = await this.ingest(principal, attempt, {
      events: [{ eventType, eventId, occurredAt, metadata, questionId, sectionId, snapshotRef }],
      device: body.device ?? null,
      sessionId,
      // A single report keeps its original contract: refused once the attempt has ended.
      allowLate: false,
    });
    const only = batch.results[0];
    const recorded = only?.status === 'STORED' || only?.status === 'DUPLICATE';
    const dto: ProctorEventResultDto = {
      recorded,
      duplicate: only?.status === 'DUPLICATE',
      violation: only?.violation ?? false,
      violationCount: batch.violationCount,
      maxViolations: batch.maxViolations,
      flagAfter: batch.flagAfter,
      policyEnabled: batch.policyEnabled,
      action: batch.action,
      severity: only?.severity ?? null,
      actions: batch.actions,
      paused: batch.paused,
    };
    return batch.attemptStatus === 'FORCED_SUBMITTED' && only?.status === 'STORED'
      ? { ...dto, attemptStatus: 'FORCED_SUBMITTED' }
      : dto;
  }

  /**
   * A batch of browser events (docs/proctoring-events-api.md): each one is STORED, a DUPLICATE of
   * one already stored (retries and offline replays are safe), DROPPED (cap, repeated network
   * state, after the attempt ended) or REJECTED (metadata that does not fit its type). The whole
   * batch is one transaction under the attempt's lock, so the violation count and the policy
   * (FORCE_SUBMIT) see every event once. Events buffered offline may still arrive for 24 hours
   * after the attempt ended: they are stored for review only.
   */
  async recordProctorEvents(
    principal: Principal,
    attemptId: string,
    body: ProctorEventBatchBody,
    sessionId: string | null,
  ): Promise<ProctorEventBatchResultDto> {
    const attempt = await this.read(principal, attemptId, sessionId);
    return this.ingest(principal, attempt, {
      events: body.events,
      device: body.device ?? null,
      sessionId,
      allowLate: true,
    });
  }

  private async ingest(
    principal: Principal,
    attempt: AttemptRow,
    input: {
      events: readonly IncomingContextEvent[];
      device: DeviceInfo | null;
      sessionId: string | null;
      allowLate: boolean;
    },
  ): Promise<ProctorEventBatchResultDto> {
    const now = this.now();
    const endOf = (row: AttemptRow): Date | null => {
      if (stateOf(row.status, row.expires_at, now) === 'ACTIVE') return null;
      return (FINISHED_STATUSES as readonly string[]).includes(row.status)
        ? (row.submitted_at ?? row.expires_at)
        : new Date(0);
    };
    const usable = (ended: Date | null) =>
      ended === null || (input.allowLate && acceptsLateEvents(ended, now));
    if (!usable(endOf(attempt))) throw new AppError('ATTEMPT_NOT_ACTIVE');

    const effective = effectiveRules(attempt);
    const policy = standingOf(effective);
    const retention = await proctoringRetention(this.deps.settings, {
      organizationId: attempt.organization_id,
      schoolId: attempt.school_id,
    });
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamRunnerRepository(trx);
      // The attempt lock serializes concurrent batches, so the dedup checks cannot race.
      const locked = await repository.findOwned(attempt.id, principal.userId, true);
      if (!locked) throw new AppError('ATTEMPT_NOT_FOUND');
      const ended = endOf(locked);
      if (!usable(ended)) throw new AppError('ATTEMPT_NOT_ACTIVE');

<<<<<<< Updated upstream
      // The server counts the violations itself; the browser's count is never used.
      const violations = counts.violations + (isViolation(body.eventType) ? 1 : 0);
      if (
        policy.enabled &&
        policy.action === 'FORCE_SUBMIT' &&
        isViolation(body.eventType) &&
        violations >= policy.maxViolations
      ) {
        const forced = await finalizeExamAttempt(trx, {
          attemptId: attempt.id,
          submissionType: 'PROCTOR_FORCED',
          actor: { type: 'SYSTEM', id: null },
          now,
          timeZone: this.deps.timeZone,
          reasonCode: 'PROCTORING_VIOLATION_THRESHOLD',
          reason: 'Configured proctoring violation threshold exceeded',
          details: {
            threshold: policy.maxViolations,
            violationCount: violations,
            action: policy.action,
          },
        });
        return { recorded: true as const, forced };
      }
      return { recorded: true as const };
=======
      const ids = input.events.flatMap((event) => (event.eventId ? [event.eventId] : []));
      const questionIds = [
        ...new Set(input.events.flatMap((event) => (event.questionId ? [event.questionId] : []))),
      ];
      const counts = await repository.proctorCounts(attempt.id, violationTypesOf(effective));
      const known = await repository.knownClientEvents(attempt.id, ids);
      const latestNetwork = await repository.latestNetworkEvent(attempt.id);
      const questions = await repository.attemptQuestionSections(attempt.id, questionIds);
      const sections = await repository.sectionCount(attempt.id);

      const plan = planBatch(input.events, {
        known,
        latestNetwork,
        stored: counts.total,
        cap: MAX_PROCTOR_EVENTS,
        endedAt: ended,
      });
      const latest = ended === null ? now : new Date(Math.min(ended.getTime(), now.getTime()));
      const accepted = input.events.filter((_, index) => plan[index]?.action === 'STORE');
      const recorded =
        accepted.length === 0
          ? {
              stored: [],
              violationCount: counts.violations,
              forced: null,
              actions: [],
              paused: locked.paused_at !== null,
              audit: [],
            }
          : await recordAttemptEvents(trx, {
              attempt: locked,
              events: accepted.map((event) => {
                const claimed = new Date(event.occurredAt);
                const questionSection = event.questionId
                  ? questions.get(event.questionId)
                  : undefined;
                const named = sectionPositionOf(event.sectionId);
                return {
                  type: event.eventType,
                  occurredAt: clampToAttempt(claimed, attempt.started_at, latest),
                  details: event.metadata ?? {},
                  clientEventId: event.eventId ?? null,
                  clientOccurredAt: claimed,
                  questionId: questionSection === undefined ? null : (event.questionId ?? null),
                  sectionPosition:
                    questionSection ?? (named !== null && named <= sections ? named : null),
                  clientSnapshotRef: event.snapshotRef ?? null,
                };
              }),
              sessionId: input.sessionId,
              now,
              timeZone: this.deps.timeZone,
              retentionDays: retention.eventDays,
              device: input.device,
              late: ended !== null,
            });

      let next = 0;
      const results = input.events.map((event, index) => {
        const decision = plan[index] ?? { action: 'DROP' as const, reason: 'EVENT_LIMIT' as const };
        const violation = countsAsViolation(effective, event.eventType);
        const eventId = event.eventId ?? '';
        switch (decision.action) {
          case 'STORE': {
            const stored = recorded.stored[next];
            next += 1;
            return stored
              ? {
                  eventId,
                  status: 'STORED' as const,
                  reason: null,
                  severity: stored.severity,
                  violation,
                }
              : {
                  eventId,
                  status: 'DROPPED' as const,
                  reason: 'EVENT_LIMIT' as const,
                  severity: null,
                  violation,
                };
          }
          case 'DUPLICATE':
            return {
              eventId,
              status: 'DUPLICATE' as const,
              reason: null,
              severity: decision.severity,
              violation,
            };
          case 'DROP':
            return {
              eventId,
              status: 'DROPPED' as const,
              reason: decision.reason,
              severity: null,
              violation,
            };
          case 'REJECT':
            return {
              eventId,
              status: 'REJECTED' as const,
              reason: decision.reason,
              severity: null,
              violation,
            };
        }
      });
      return { results, recorded, status: locked.status, late: ended !== null };
>>>>>>> Stashed changes
    });

    const forced = outcome.recorded.forced;
    await recordAudit(this.deps.audit, outcome.recorded.audit);
    if (forced?.created) await recordAudit(this.deps.audit, forced.audit);
    const status = forced?.attemptStatus ?? outcome.status;
    return {
      results: outcome.results,
      attemptStatus: (ATTEMPT_STATUS_VALUES as readonly string[]).includes(status)
        ? (status as (typeof ATTEMPT_STATUS_VALUES)[number])
        : 'SUBMITTED',
      late: outcome.late,
      violationCount: outcome.recorded.violationCount,
      maxViolations: policy.maxViolations,
      flagAfter: policy.flagAfter,
      policyEnabled: policy.enabled,
      action: policy.action,
      actions: [...outcome.recorded.actions],
      paused: outcome.recorded.paused,
    };
  }

  // --- POST /resume ---------------------------------------------------------------------------------

  /** The policy captured when the attempt started (defaults for an older attempt). */
  private static policyOf(attempt: AttemptRow): ResumePolicy {
    const parsed = resumePolicySchema.safeParse(attempt.resume_policy ?? {});
    return parsed.success ? parsed.data : DEFAULT_RESUME_POLICY;
  }

  private async supportContact(attempt: AttemptRow) {
    const contact = await this.deps.settings.get(
      { organizationId: attempt.organization_id, schoolId: attempt.school_id },
      'support.contact',
      z.string().trim().min(1).max(200),
    );
    return contact ? [{ field: 'supportContact', issue: contact }] : undefined;
  }

  /**
   * Opens (or takes over) the attempt for a browser session. The first session is not a resume;
   * the same session again is a no-op heartbeat; a different one is a resume, counted against the
   * captured policy under the attempt's row lock, so concurrent tabs cannot overshoot the limit.
   */
  async resume(
    principal: Principal,
    attemptId: string,
    body: ResumeBody,
    origin: RequestOrigin,
  ): Promise<ResumeResultDto> {
    let refusedAttempt: AttemptRow | undefined;
    try {
      const result = await this.write(
        principal,
        attemptId,
        body.sessionId,
        async (repository, attempt, now) => {
          const policy = ExamRunnerService.policyOf(attempt);
          const max = maxResumesOf(attempt);
          const remaining = remainingSeconds(attempt.expires_at, now);
          const sessions = await repository.sessionsOf(attempt.id);
          const active = sessions.find((session) => session.status === 'ACTIVE');
          const respond = (outcome: SessionOutcome, count: number, lastSaved: Date | null) => ({
            outcome,
            count,
            lastSaved,
            max,
            policy,
            expiresAt: attempt.expires_at,
          });
          const retention = await proctoringRetention(this.deps.settings, {
            organizationId: attempt.organization_id,
            schoolId: attempt.school_id,
          });
          const rootEvent = {
            organizationId: attempt.organization_id,
            attemptId: attempt.id,
            severity: 'INFO' as const,
            occurredAt: now,
            retentionUntil: retentionUntil(now, retention.eventDays),
            sessionId: body.sessionId,
          };
          const open = async () => {
            await repository.insertSession({
              attemptId: attempt.id,
              studentId: principal.userId,
              sessionId: body.sessionId,
              now,
              ip: origin.ip,
              userAgent: origin.userAgent,
              fingerprint: origin.fingerprint,
              authSessionId: principal.sessionId,
            });
          };

          if (sessions.length === 0) {
            await open();
            await repository.setResumeState(attempt.id, {
              activeSessionId: body.sessionId,
              now,
            });
            await repository.insertProctorEvent({
              ...rootEvent,
              type: 'SESSION_STARTED',
              details: { remainingTimeSeconds: remaining },
            });
            return respond(
              'STARTED',
              attempt.resume_count,
              await repository.lastSavedAt(attempt.id),
            );
          }
          if (active?.session_id === body.sessionId) {
            await repository.heartbeat(attempt.id, body.sessionId, now);
            return respond(
              'CONTINUED',
              attempt.resume_count,
              await repository.lastSavedAt(attempt.id),
            );
          }

          const fresh =
            active !== undefined &&
            now.getTime() - active.last_heartbeat_at.getTime() < SESSION_STALE_MS;
<<<<<<< Updated upstream
          // A running session opened under another sign-in is a second device, not a second tab
          // (docs/exam-single-session-api.md): the concurrent-session policy decides, not the tab rules.
          const secondDevice =
            fresh &&
            active.auth_session_id != null &&
            active.auth_session_id !== principal.sessionId;
          const terminate =
            secondDevice && attempt.concurrent_session_policy === 'TERMINATE_PREVIOUS';
          if (secondDevice && !terminate) {
            throw new AppError('ACTIVE_EXAM_SESSION');
          }
=======
>>>>>>> Stashed changes
          if (!policy.enabled) throw new AppError('RESUME_NOT_ALLOWED');
          if (fresh && !terminate && !policy.allowNewTabResume) {
            throw new AppError('SESSION_ACTIVE_ELSEWHERE');
          }
          if (!fresh && !policy.allowBrowserRestart) throw new AppError('RESUME_NOT_ALLOWED');
          if (attempt.resume_count + 1 > max) throw new AppError('MAX_RESUMES_EXCEEDED');

          if (active) {
            await repository.endSession(attempt.id, active.session_id, 'REPLACED', now);
            await repository.insertProctorEvent({
              ...rootEvent,
              sessionId: active.session_id,
              type: 'SESSION_ENDED',
              details: { reason: 'REPLACED' },
            });
          }
          if (terminate) {
            const revoked = await repository.revokeOtherSignIns(
              principal.userId,
              principal.sessionId,
              now,
            );
            await recordConcurrentSessionEvent(repository.executor, {
              organizationId: attempt.organization_id,
              attemptId: attempt.id,
              type: 'CONCURRENT_SESSION_TERMINATED',
              now,
              origin,
              sessionId: active.session_id,
              details: {
                policy: 'TERMINATE_PREVIOUS',
                source: 'EXAM_RESUME',
                otherSessions: revoked,
                sameFingerprint:
                  origin.fingerprint !== null && origin.fingerprint === active.device_fingerprint,
              },
            });
          }
          await open();
          const count = attempt.resume_count + 1;
          await repository.setResumeState(attempt.id, {
            resumeCount: count,
            lastResumedAt: now,
            activeSessionId: body.sessionId,
            now,
          });
          await repository.insertProctorEvent({
            ...rootEvent,
            type: 'SESSION_STARTED',
            details: { remainingTimeSeconds: remaining },
          });
          await repository.insertProctorEvent({
            ...rootEvent,
            type: 'EXAM_RESUMED',
            details: {
              resumeNumber: count,
              sessionId: body.sessionId,
              remainingTimeSeconds: remaining,
              reason: fresh ? 'NEW_TAB' : 'BROWSER_RESTART',
            },
          });
          return respond('RESUMED', count, await repository.lastSavedAt(attempt.id));
        },
        { enforceSession: false, submittedCode: 'ATTEMPT_NOT_ACTIVE', allowPaused: true },
      );

      const outcome = result;
      const { max, policy } = outcome;
      const now = this.now();
      if (outcome.outcome === 'RESUMED') {
        await this.deps.audit.record({
          action: 'exam-attempts.resumed',
          outcome: 'success',
          resource: { type: 'exam-attempt', id: attemptId },
          metadata: { resumeNumber: outcome.count, maxResumes: max },
        });
      }
      return {
        attemptId,
        status: 'IN_PROGRESS',
        resumeAllowed: true,
        sessionId: body.sessionId,
        sessionStatus: outcome.outcome,
        resumeCount: outcome.count,
        maxResumes: max,
        resumesRemaining: Math.max(0, max - outcome.count),
        serverTime: now.toISOString(),
        expiresAt: outcome.expiresAt.toISOString(),
        remainingTimeSeconds: remainingSeconds(outcome.expiresAt, now),
        lastSavedAt: outcome.lastSaved?.toISOString() ?? null,
        policy: {
          allowNewTabResume: policy.allowNewTabResume,
          allowBrowserRestart: policy.allowBrowserRestart,
          timerContinuesWhileOffline: true,
        },
      };
    } catch (error) {
      if (
        error instanceof AppError &&
        (error.code === 'MAX_RESUMES_EXCEEDED' ||
          error.code === 'RESUME_NOT_ALLOWED' ||
          error.code === 'SESSION_ACTIVE_ELSEWHERE' ||
          error.code === 'ACTIVE_EXAM_SESSION')
      ) {
        refusedAttempt = await new ExamRunnerRepository(this.deps.db).findOwned(
          attemptId,
          principal.userId,
        );
        await this.deps.audit.record({
          action: 'exam-attempts.resume.refused',
          outcome: 'denied',
          resource: { type: 'exam-attempt', id: attemptId },
          metadata: { code: error.code },
        });
        if (refusedAttempt && error.code === 'ACTIVE_EXAM_SESSION') {
          // The rolled-back transaction wrote nothing, so the incident is stored here.
          await recordConcurrentSessionEvent(this.deps.db, {
            organizationId: refusedAttempt.organization_id,
            attemptId: refusedAttempt.id,
            type: 'CONCURRENT_SESSION_BLOCKED',
            now: this.now(),
            origin,
            sessionId: body.sessionId,
            details: { policy: 'BLOCK_NEW', source: 'EXAM_RESUME' },
          });
        }
        if (
          refusedAttempt &&
          (error.code === 'MAX_RESUMES_EXCEEDED' || error.code === 'RESUME_NOT_ALLOWED')
        ) {
          const details = await this.supportContact(refusedAttempt);
          if (details) throw new AppError(error.code, { details });
        }
      }
      throw error;
    }
  }

  // --- submission ---------------------------------------------------------------------------------

  private static submitResult(
    submission: SubmissionView,
    status: SubmitResultDto['status'],
  ): SubmitResultDto {
    return {
      attemptId: submission.attemptId,
      submissionId: submission.submissionId,
      status,
      submissionType: submission.submissionType,
      submittedAt: submission.submittedAt.toISOString(),
      receiptNumber: submission.receiptNumber,
      autoSubmitted: submission.submissionType === 'TIMEOUT',
      answeredCount: submission.answered,
      unansweredCount: submission.unanswered,
      markedForReviewCount: submission.marked,
    };
  }

  /**
   * Stores the response under the idempotency key (same transaction as the finalization). A key
   * already used for another attempt or request is refused, which rolls the whole request back.
   */
  private static async storeKey(
    repository: ExamRunnerRepository,
    key: string | null,
    values: {
      attemptId: string;
      submissionId: string;
      requestType: 'SUBMIT' | 'FORCE_SUBMIT';
      payload: unknown;
    },
  ): Promise<void> {
    if (!key) return;
    await repository.insertIdempotency({ key, ...values });
    const stored = await repository.findIdempotency(key);
    if (
      stored &&
      (stored.attempt_id !== values.attemptId || stored.request_type !== values.requestType)
    ) {
      throw new AppError('IDEMPOTENCY_KEY_REUSED');
    }
  }

  private async auditDuplicate(
    attemptId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.audit.record({
      action: 'exam-attempts.submit.duplicate-request',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attemptId },
      metadata: { event: 'EXAM_SUBMISSION_DUPLICATE_REQUEST', ...metadata },
    });
  }

  /**
   * `POST /submit`: finalizes the student's attempt through the shared flow, or returns the
   * submission it already has (a repeat, an expiry or a forced submission that came first). A
   * retried request with the same idempotency key gets the stored response back.
   */
  async submit(
    principal: Principal,
    attemptId: string,
    body: SubmitBody,
    sessionId: string | null,
    headerKey: string | null = null,
  ): Promise<{ result: SubmitResultDto; replayed: boolean }> {
    const key = body.idempotencyKey ?? headerKey;
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamRunnerRepository(trx);
      // The row lock puts concurrent submits, the worker and a proctor in a single file.
      const attempt = await repository.findOwned(attemptId, principal.userId, true);
      if (!attempt) return null;
      if (key) {
        const stored = await repository.findIdempotency(key);
        if (stored) {
          if (stored.attempt_id !== attempt.id || stored.request_type !== 'SUBMIT') {
            throw new AppError('IDEMPOTENCY_KEY_REUSED');
          }
          return {
            kind: 'replay' as const,
            payload: stored.response_payload as SubmitResultDto,
            submissionId: stored.submission_id,
          };
        }
      }
      const state = stateOf(attempt.status, attempt.expires_at, now);
      if (state === 'INACTIVE' && !FINISHED_STATUSES.some((status) => status === attempt.status)) {
        throw new AppError('ATTEMPT_NOT_ACTIVE');
      }
      if (state === 'ACTIVE') await this.enforceSession(repository, attempt, sessionId, now);
      if (state === 'ACTIVE' && attempt.paused_at !== null) throw new AppError('ATTEMPT_PAUSED');
      const finalized = await finalizeExamAttempt(trx, {
        attemptId: attempt.id,
        // The server clock decides: after the deadline this becomes TIMEOUT whatever was asked.
        submissionType: 'MANUAL',
        actor: { type: 'STUDENT', id: principal.userId },
        now,
        timeZone: this.deps.timeZone,
      });
      if (!finalized) throw new AppError('ATTEMPT_NOT_ACTIVE');
      const result = ExamRunnerService.submitResult(finalized.submission, finalized.attemptStatus);
      await ExamRunnerService.storeKey(repository, key, {
        attemptId: attempt.id,
        submissionId: finalized.submission.submissionId,
        requestType: 'SUBMIT',
        payload: result,
      });
      return { kind: 'done' as const, finalized, result };
    });
    if (!outcome) throw new AppError('ATTEMPT_NOT_FOUND');
    if (outcome.kind === 'replay') {
      await this.auditDuplicate(attemptId, {
        reason: 'IDEMPOTENCY_REPLAY',
        submissionId: outcome.submissionId,
      });
      return { result: outcome.payload, replayed: true };
    }
    if (outcome.finalized.created) {
      await recordAudit(this.deps.audit, outcome.finalized.audit);
    } else {
      await this.auditDuplicate(attemptId, {
        reason: 'ALREADY_SUBMITTED',
        submissionId: outcome.finalized.submission.submissionId,
        submissionType: outcome.finalized.submission.submissionType,
        hasIdempotencyKey: key !== null,
      });
    }
    return { result: outcome.result, replayed: false };
  }

  // --- GET /submission-summary -----------------------------------------------------------------

  async submissionSummary(
    principal: Principal,
    attemptId: string,
    sessionId: string | null,
  ): Promise<SubmissionSummaryDto> {
    const attempt = await this.read(principal, attemptId, sessionId);
    const repository = new ExamRunnerRepository(this.deps.db);
    const rows = await repository.questions(attempt.id);
    const now = this.now();
    const active = attempt.status === 'IN_PROGRESS';
    const answered = rows.filter((row) => row.answered_at !== null).length;
    return {
      attemptId: attempt.id,
      status: active ? 'IN_PROGRESS' : finishedStatus(attempt.status),
      totalQuestions: rows.length,
      answered,
      unanswered: rows.length - answered,
      markedForReview: rows.filter((row) => row.is_marked_for_review === true).length,
      answeredAndMarked: rows.filter(
        (row) => row.is_marked_for_review === true && row.answered_at !== null,
      ).length,
      remainingTimeSeconds: active ? remainingSeconds(attempt.expires_at, now) : 0,
      serverTime: now.toISOString(),
      canSubmit: active && now.getTime() < attempt.expires_at.getTime(),
    };
  }

  // --- GET /submission-receipt -----------------------------------------------------------------

  async receipt(principal: Principal, attemptId: string): Promise<SubmissionReceiptDto> {
    const repository = new ExamRunnerRepository(this.deps.db);
    let attempt = await repository.findOwned(attemptId, principal.userId);
    if (!attempt) throw new AppError('ATTEMPT_NOT_FOUND');
    if (stateOf(attempt.status, attempt.expires_at, this.now()) === 'EXPIRED') {
      // An expired attempt is finalized now, so the receipt exists the moment it is asked for.
      attempt = await this.read(principal, attemptId, null);
    }
    const submission = await repository.submissionOf(attempt.id);
    if (!submission) throw new AppError('ATTEMPT_NOT_ACTIVE');
    const result = await repository.resultStatus(attempt.id);
    return {
      receiptNumber: submission.receipt_number,
      submissionId: submission.id,
      attemptId: attempt.id,
      submissionType: submission.submission_type,
      submittedAt: submission.submitted_at.toISOString(),
      status: finishedStatus(attempt.status),
      studentName: attempt.student_name,
      examName: attempt.exam_title,
      level: levelKey(attempt.level_code),
      levelName: attempt.level_name,
      examCycle: null,
      totalQuestions: submission.answered_count + submission.unanswered_count,
      answered: submission.answered_count,
      unanswered: submission.unanswered_count,
      markedForReview: submission.marked_count,
      // Marks and outcome are never part of a receipt; only whether staff published the result.
      resultStatus: result === 'PUBLISHED' || result === 'WITHHELD' ? result : 'PENDING_REVIEW',
      documentUrl: null,
      generatedAt: submission.generated_at.toISOString(),
    };
  }

  // --- POST /api/v1/proctor/exam-attempts/:attemptId/force-submit ------------------------------

  /**
   * A proctor/admin ends someone's attempt through the same flow. For the violation-threshold
   * reason the server recounts the violations from the stored events and refuses when the policy
   * captured on the attempt says the threshold is not reached. Never changes answers or scores.
   */
  async forceSubmit(
    principal: Principal,
    attemptId: string,
    body: ForceSubmitBody,
  ): Promise<{ result: ForceSubmitResultDto; replayed: boolean }> {
    const now = this.now();
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamRunnerRepository(trx);
      const attempt = await repository.findForFinalize(attemptId);
      // Another organization's attempt is simply not found.
      if (!attempt || attempt.organization_id !== principal.tenant?.organizationId) return null;
      const stored = await repository.findIdempotency(body.idempotencyKey);
      if (stored) {
        if (stored.attempt_id !== attempt.id || stored.request_type !== 'FORCE_SUBMIT') {
          throw new AppError('IDEMPOTENCY_KEY_REUSED');
        }
        return {
          kind: 'replay' as const,
          payload: stored.response_payload as ForceSubmitResultDto,
          submissionId: stored.submission_id,
        };
      }
      let violations = 0;
      let threshold = 0;
      if (attempt.status === 'IN_PROGRESS') {
        const policy = ExamRunnerService.proctoringPolicyOf(attempt);
        const types = violationTypesOf(effectiveRules(attempt));
        violations = (await repository.proctorCounts(attempt.id, types)).violations;
        threshold = policy.maxViolations;
        // Reached: the violation limit (when the rules have one), or a rule flagged the attempt.
        const reached =
          policy.enabled &&
          ((policy.maxViolations > 0 && violations >= policy.maxViolations) ||
            attempt.proctoring_review_status === 'FLAGGED');
        if (body.reasonCode === 'PROCTORING_VIOLATION_THRESHOLD' && !reached) {
          throw new AppError('THRESHOLD_NOT_REACHED', {
            details: [
              {
                field: 'violationCount',
                issue: policy.enabled
                  ? `${String(violations)} of ${String(policy.maxViolations)} violations recorded.`
                  : 'Proctoring thresholds are switched off for this attempt.',
              },
            ],
          });
        }
      }
      const finalized = await finalizeExamAttempt(trx, {
        attemptId: attempt.id,
        submissionType: 'PROCTOR_FORCED',
        actor: { type: 'PROCTOR', id: principal.userId },
        now,
        timeZone: this.deps.timeZone,
        reasonCode: body.reasonCode,
        reason: body.reason,
        details: {
          threshold,
          violationCount: violations,
          ...(body.violationCount === undefined
            ? {}
            : { clientViolationCount: body.violationCount }),
        },
      });
      if (!finalized) throw new AppError('ATTEMPT_NOT_ACTIVE');
      const result: ForceSubmitResultDto = {
        attemptId: attempt.id,
        submissionId: finalized.submission.submissionId,
        status: finalized.attemptStatus,
        submissionType: finalized.submission.submissionType,
        submittedAt: finalized.submission.submittedAt.toISOString(),
        alreadySubmitted: !finalized.created,
      };
      await ExamRunnerService.storeKey(repository, body.idempotencyKey, {
        attemptId: attempt.id,
        submissionId: finalized.submission.submissionId,
        requestType: 'FORCE_SUBMIT',
        payload: result,
      });
      return { kind: 'done' as const, finalized, result };
    });
    if (!outcome) throw new AppError('ATTEMPT_NOT_FOUND');
    if (outcome.kind === 'replay') {
      await this.auditDuplicate(attemptId, {
        reason: 'IDEMPOTENCY_REPLAY',
        submissionId: outcome.submissionId,
        request: 'FORCE_SUBMIT',
      });
      return { result: outcome.payload, replayed: true };
    }
    if (outcome.finalized.created) {
      await recordAudit(this.deps.audit, outcome.finalized.audit);
    } else {
      await this.auditDuplicate(attemptId, {
        reason: 'ALREADY_SUBMITTED',
        submissionId: outcome.finalized.submission.submissionId,
        submissionType: outcome.finalized.submission.submissionType,
        request: 'FORCE_SUBMIT',
      });
    }
    return { result: outcome.result, replayed: false };
  }
}

import type { Kysely } from 'kysely';

import type { Database } from '../../database/schema.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
import { logEvent } from '../../observability/logger.js';
import { M } from '../../observability/metric-names.js';
import { getMetrics } from '../../observability/metrics.js';
import { EmailNotificationQueue } from '../email-notifications/index.js';
import { enqueueEvaluationJob } from '../exam-evaluation/index.js';
import { formatInstant } from '../exam-scheduling/exam-scheduling.rules.js';
import { markEligibilityUsed } from '../level-eligibility/index.js';

import { ExamRunnerRepository, type SubmissionRow } from './exam-runner.repository.js';
import type { SubmissionType } from './exam-runner.tables.js';
import { effectiveRules, violationTypesOf } from './rule-engine.js';

/**
 * The single exam finalization flow (docs/exam-submission-api.md). A manual submit, an expiry
 * found by a request or by the worker, and a proctor's forced submit all end an attempt here, in
 * one transaction under the attempt's row lock. The attempt gets exactly one submission, one
 * receipt, one evaluation job and one receipt email: whoever finalizes first wins, everyone else gets
 * that submission back and nothing is written.
 */

export type FinishedStatus = 'SUBMITTED' | 'AUTO_SUBMITTED' | 'FORCED_SUBMITTED';

export const FINISHED_STATUSES: readonly FinishedStatus[] = [
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'FORCED_SUBMITTED',
];

export const finishedStatusOf = (status: string): FinishedStatus =>
  status === 'AUTO_SUBMITTED' || status === 'FORCED_SUBMITTED' ? status : 'SUBMITTED';

const STATUS_BY_TYPE: Record<SubmissionType, FinishedStatus> = {
  MANUAL: 'SUBMITTED',
  TIMEOUT: 'AUTO_SUBMITTED',
  PROCTOR_FORCED: 'FORCED_SUBMITTED',
};

const TYPE_LABELS: Record<SubmissionType, string> = {
  MANUAL: 'Manual',
  TIMEOUT: 'Time expired',
  PROCTOR_FORCED: 'Proctor action',
};

const AUDIT_BY_TYPE: Record<SubmissionType, { action: string; event: string }> = {
  MANUAL: { action: 'exam-attempts.submit.manual', event: 'EXAM_SUBMIT_MANUAL' },
  TIMEOUT: { action: 'exam-attempts.submit.timeout', event: 'EXAM_SUBMIT_TIMEOUT' },
  PROCTOR_FORCED: {
    action: 'exam-attempts.submit.proctor-forced',
    event: 'EXAM_SUBMIT_PROCTOR_FORCED',
  },
};

export interface FinalizeActor {
  readonly type: 'STUDENT' | 'SYSTEM' | 'PROCTOR';
  /** The user id of a student or proctor; null for the system. */
  readonly id: string | null;
}

export interface FinalizeRequest {
  readonly attemptId: string;
  /** What the caller asks for; the server clock wins (an expired attempt is always TIMEOUT). */
  readonly submissionType: SubmissionType;
  readonly actor: FinalizeActor;
  readonly now: Date;
  readonly timeZone: string;
  readonly reasonCode?: string;
  readonly reason?: string;
  /** Extra audit metadata (e.g. the violation threshold and count of a forced submission). */
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface SubmissionView {
  readonly submissionId: string;
  readonly attemptId: string;
  readonly submissionType: SubmissionType;
  readonly submittedAt: Date;
  readonly receiptNumber: string;
  readonly generatedAt: Date;
  readonly actorType: 'STUDENT' | 'SYSTEM' | 'PROCTOR';
  readonly answered: number;
  readonly unanswered: number;
  readonly marked: number;
}

export interface FinalizeOutcome {
  readonly submission: SubmissionView;
  readonly attemptStatus: FinishedStatus;
  /** False when the attempt had already been finalized: nothing was written. */
  readonly created: boolean;
  /** Audit events to record after the transaction commits (only when `created`). */
  readonly audit: readonly AuditInput[];
}

export function viewOf(row: SubmissionRow): SubmissionView {
  return {
    submissionId: row.id,
    attemptId: row.attempt_id,
    submissionType: row.submission_type,
    submittedAt: row.submitted_at,
    receiptNumber: row.receipt_number,
    generatedAt: row.generated_at,
    actorType: row.actor_type,
    answered: row.answered_count,
    unanswered: row.unanswered_count,
    marked: row.marked_count,
  };
}

/**
 * Ends the attempt, or returns the submission it already has. `null`: the attempt does not exist
 * or ended without a submission (disqualified/abandoned), so there is nothing to finalize.
 */
export async function finalizeExamAttempt(
  trx: DbExecutor,
  request: FinalizeRequest,
): Promise<FinalizeOutcome | null> {
  const repository = new ExamRunnerRepository(trx);
  const attempt = await repository.findForFinalize(request.attemptId);
  if (!attempt) return null;

  if (attempt.status !== 'IN_PROGRESS') {
    const existing = await repository.submissionOf(attempt.id);
    if (!existing) return null;
    return {
      submission: viewOf(existing),
      attemptStatus: finishedStatusOf(attempt.status),
      created: false,
      audit: [],
    };
  }

  const { now } = request;
  const expired = now.getTime() >= attempt.expires_at.getTime();
  const type: SubmissionType = expired ? 'TIMEOUT' : request.submissionType;
  const status = STATUS_BY_TYPE[type];
  // An expiry is stamped with the deadline itself, not with whenever the server noticed it.
  const submittedAt = type === 'TIMEOUT' ? attempt.expires_at : now;

  const rows = await repository.questions(attempt.id);
  const answered = rows.filter((row) => row.answered_at !== null).length;
  const marked = rows.filter((row) => row.is_marked_for_review === true).length;
  const forcedReason = request.reason ?? request.reasonCode ?? 'Submitted by a proctoring action';

  await repository.finalizeAttempt(attempt.id, {
    status,
    submittedAt,
    type,
    ...(type === 'PROCTOR_FORCED'
      ? {
          forced: {
            reason: forcedReason,
            by: request.actor.type === 'PROCTOR' ? request.actor.id : null,
            at: now,
          },
        }
      : {}),
  });

  const inserted = await repository.insertSubmission({
    organizationId: attempt.organization_id,
    attemptId: attempt.id,
    studentId: attempt.student_id,
    type,
    submittedAt,
    actorType: request.actor.type,
    actorId: request.actor.id,
    reason: type === 'PROCTOR_FORCED' ? forcedReason : (request.reason ?? null),
    answered,
    unanswered: rows.length - answered,
    marked,
  });
  if (!inserted) {
    // The unique attempt_id says another transaction made the submission: return that one.
    const existing = await repository.submissionOf(attempt.id);
    if (!existing) throw new Error('submission vanished');
    return {
      submission: viewOf(existing),
      attemptStatus: finishedStatusOf(attempt.status),
      created: false,
      audit: [],
    };
  }

  // The attempt may have used up the exam's tries: the next-level eligibility is then USED.
  await markEligibilityUsed(trx, attempt.student_id, attempt.exam_id);

  // Scoring is not part of the submission: the evaluation job is queued here, in the same
  // transaction, and a worker evaluates it afterwards (docs/exam-evaluation-api.md). The student
  // gets the receipt at once, however many attempts end at the same moment.
  await enqueueEvaluationJob(trx, {
    organizationId: attempt.organization_id,
    attemptId: attempt.id,
    examId: attempt.exam_id,
  });

  // The receipt email is queued in this transaction (one row per submission: the key is unique),
  // so an email-provider outage later can only delay the email, never undo the submission.
  const recipient = await repository.recipientOf(attempt.student_id);
  if (recipient) {
    await new EmailNotificationQueue().enqueue(trx, {
      organizationId: attempt.organization_id,
      eventType: 'EXAM_SUBMISSION_RECEIPT',
      recipient: { userId: attempt.student_id, email: recipient.email, name: recipient.full_name },
      data: {
        studentName: recipient.full_name,
        examName: attempt.exam_title,
        submissionId: inserted.id,
        receiptNumber: inserted.receipt_number,
        submittedAt: formatInstant(submittedAt, request.timeZone),
        submissionType: TYPE_LABELS[type],
        answered,
        unanswered: rows.length - answered,
        markedForReview: marked,
      },
      reference: { module: 'exam-submissions', id: inserted.id },
      idempotencyKey: `EXAM_SUBMISSION_RECEIPT:${inserted.id}`,
      now,
    });
  }

  const audit = AUDIT_BY_TYPE[type];
  const events: AuditInput[] = [
    {
      action: audit.action,
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      ...(request.actor.type === 'SYSTEM' ? { actor: { type: 'system' as const, id: null } } : {}),
      metadata: {
        event: audit.event,
        submissionId: inserted.id,
        receiptNumber: inserted.receipt_number,
        submissionType: type,
        requestedType: request.submissionType,
        answered,
        total: rows.length,
        actorType: request.actor.type,
        ...(request.reasonCode ? { reasonCode: request.reasonCode } : {}),
        ...(request.reason ? { reason: request.reason } : {}),
        ...request.details,
      },
    },
  ];
  const counts = await repository.proctorCounts(
    attempt.id,
    violationTypesOf(effectiveRules(attempt)),
  );
  if (counts.critical > 0) {
    events.push({
      action: 'exam-attempts.proctor-flagged',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: attempt.id },
      ...(request.actor.type === 'SYSTEM' ? { actor: { type: 'system' as const, id: null } } : {}),
      metadata: { criticalEvents: counts.critical, violations: counts.violations },
    });
  }
  return {
    submission: viewOf(inserted),
    attemptStatus: status,
    created: true,
    audit: events,
  };
}

/** Records the audit events a finalization produced (call after the transaction commits). */
export async function recordAudit(audit: Auditor, events: readonly AuditInput[]): Promise<void> {
  for (const event of events) {
    logSubmissionEvent(event);
    await audit.record(event);
  }
}

const SUBMISSION_LOGS: Readonly<Record<string, { operation: string; message: string }>> = {
  'exam-attempts.submit.manual': { operation: 'exam.submitted', message: 'Exam submitted' },
  'exam-attempts.submit.timeout': {
    operation: 'exam.auto-submitted',
    message: 'Exam auto-submitted at the deadline',
  },
  'exam-attempts.submit.proctor-forced': {
    operation: 'exam.force-submitted',
    message: 'Exam force-submitted by a proctor',
  },
  'exam-attempts.proctor-flagged': {
    operation: 'exam.proctor-flagged',
    message: 'Exam flagged by proctoring',
  },
};

/** Submissions by type and automatic submissions (counters; enums only). */
function countSubmission(action: string, submissionType: unknown): void {
  if (!action.startsWith('exam-attempts.submit.')) return;
  const metrics = getMetrics();
  const type = typeof submissionType === 'string' ? submissionType : 'MANUAL';
  metrics.increment(M.examSubmission, { type });
  if (type === 'TIMEOUT') metrics.increment(M.examAutoSubmission);
}

/** One log line per finalization, written after the commit (attempt id, type, counts: no answers). */
function logSubmissionEvent(event: AuditInput): void {
  const known = SUBMISSION_LOGS[event.action];
  if (!known || event.resource.type !== 'exam-attempt') return;
  const metadata = event.metadata ?? {};
  countSubmission(event.action, metadata.submissionType);
  logEvent(
    known.operation,
    known.message,
    {
      attemptId: event.resource.id,
      submissionType: metadata.submissionType,
      answered: metadata.answered,
      total: metadata.total,
    },
    event.action === 'exam-attempts.proctor-flagged' ? 'warn' : 'info',
  );
}

export interface ExpiredWorkerDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly logger?: { error(object: unknown, message: string): void };
}

export interface ExpiredRunResult {
  readonly processed: number;
  readonly failed: number;
  /** True when a full batch was found, so more may be waiting. */
  readonly more: boolean;
}

/**
 * `processExpiredExamAttempts`: finalizes the attempts still IN_PROGRESS past their deadline, so
 * a closed browser, a lost connection or a crashed computer never keeps an exam open. Each attempt
 * runs in its own transaction and is claimed with `FOR UPDATE SKIP LOCKED`, so several workers (or
 * a student's request at the same moment) never finalize it twice and one failure never blocks
 * the rest; a failed attempt is simply found again on the next run.
 */
export async function processExpiredExamAttempts(
  deps: ExpiredWorkerDeps,
  options: { batchSize?: number; now?: () => Date } = {},
): Promise<ExpiredRunResult> {
  const batchSize = options.batchSize ?? 50;
  const clock = options.now ?? (() => new Date());
  const ids = await new ExamRunnerRepository(deps.db).expiredAttemptIds(clock(), batchSize);
  let processed = 0;
  let failed = 0;
  for (const attemptId of ids) {
    try {
      const outcome = await withTransaction(deps.db, async (trx) => {
        const now = clock();
        if (!(await new ExamRunnerRepository(trx).claimExpired(attemptId, now))) return null;
        return finalizeExamAttempt(trx, {
          attemptId,
          submissionType: 'TIMEOUT',
          actor: { type: 'SYSTEM', id: null },
          now,
          timeZone: deps.timeZone,
        });
      });
      if (outcome?.created) {
        processed += 1;
        await recordAudit(deps.audit, outcome.audit);
      }
    } catch (error) {
      failed += 1;
      deps.logger?.error({ err: error, attemptId }, 'expired exam attempt was not finalized');
    }
  }
  return { processed, failed, more: ids.length >= batchSize && processed > 0 };
}

import type { Kysely } from 'kysely';

import type { Database } from '../../database/schema.js';
import type { DbExecutor } from '../../database/transaction.js';

import {
  type CycleRow,
  type FinalizedAttemptRow,
  ReattemptRepository,
  type StudentRow,
  type UnfinishedRegistrationRow,
} from './reattempt.repository.js';
import { resolveRule } from './reattempt.resolution.js';
import {
  type AttemptResultState,
  type CycleCandidate,
  dayInZone,
  DEFAULT_RULE,
  type EligibilityEvaluation,
  evaluateEligibility,
  type FinalizedAttempt,
  paymentRequired,
  registrationApiStatus,
  registrationOpen,
  type ResolvedRule,
} from './reattempt.rules.js';
import type { CycleDto, EligibilityDto } from './reattempt.schemas.js';

/** The currency of a fee when no exam gives one (the payments default). */
export const DEFAULT_CURRENCY = 'INR';

/** Everything the eligibility decision read, kept for the endpoints that build on it. */
export interface EligibilityContext {
  readonly student: StudentRow;
  readonly levelId: string | null;
  /** The level-wide rule (or the defaults). */
  readonly rule: ResolvedRule;
  readonly evaluation: EligibilityEvaluation;
  readonly cycles: readonly CycleCandidate[];
  readonly unfinished: readonly UnfinishedRegistrationRow[];
}

/** What a published result says about an attempt (shared with the attempt history). */
export function resultStateOf(row: {
  attempt_status: string;
  result_status: string | null;
  result_outcome: string | null;
  qualification_status: string | null;
}): AttemptResultState {
  if (row.result_status !== 'PUBLISHED') return 'NOT_PUBLISHED';
  if (row.attempt_status === 'DISQUALIFIED' || row.result_outcome === 'DISQUALIFIED') {
    return 'DISQUALIFIED';
  }
  if (row.qualification_status === 'QUALIFIED') return 'QUALIFIED';
  if (row.qualification_status === 'NOT_QUALIFIED') return 'NOT_QUALIFIED';
  if (row.qualification_status === 'PENDING_RANKING') return 'NOT_PUBLISHED';
  return row.result_outcome === 'PASS' ? 'QUALIFIED' : 'NOT_QUALIFIED';
}

function toFinalizedAttempt(row: FinalizedAttemptRow): FinalizedAttempt {
  return {
    attemptId: row.attempt_id,
    examId: row.exam_id,
    examName: row.exam_name,
    finishedAt: row.finished_at,
    resultState: resultStateOf(row),
    percentage: row.result_status === 'PUBLISHED' && row.percentage ? Number(row.percentage) : null,
  };
}

function toCandidate(row: CycleRow): CycleCandidate {
  return {
    examId: row.id,
    name: row.title,
    startsAt: row.starts_at,
    registrationOpensAt: row.registration_opens_at,
    registrationClosesAt: row.registration_closes_at,
    currency: row.currency,
  };
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

export interface EligibilityDeps {
  readonly db: Kysely<Database>;
  readonly timeZone: string;
  readonly now?: () => Date;
}

/**
 * Reads the facts and runs the ordered eligibility decision of decision 3. Used by the student
 * endpoints, by registration (inside its transaction) and by the improvement plan.
 */
export class ReattemptEligibility {
  constructor(private readonly deps: EligibilityDeps) {}

  now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** Reads every fact (pass the transaction's executor to read under its lock). */
  async load(
    student: StudentRow,
    db: DbExecutor,
    now: Date = this.now(),
  ): Promise<EligibilityContext> {
    const repository = new ReattemptRepository(db);
    const level = await repository.levelOne(student.organization_id);
    const rule = level
      ? await resolveRule(db, student.organization_id, level.id, null)
      : DEFAULT_RULE;
    const [finalized, unfinished, grant, candidates] = level
      ? await Promise.all([
          repository.finalizedAttempts(student.user_id, level.id),
          repository.unfinishedRegistrations(student.user_id, level.id),
          repository.activeGrant(student.user_id, level.id),
          student.category_id
            ? repository.cycleCandidates(
                student.organization_id,
                student.category_id,
                level.id,
                student.user_id,
                now,
              )
            : Promise.resolve([] as CycleRow[]),
        ])
      : [
          [] as FinalizedAttemptRow[],
          [] as UnfinishedRegistrationRow[],
          undefined,
          [] as CycleRow[],
        ];
    const evaluation = evaluateEligibility({
      now,
      timeZone: this.deps.timeZone,
      rule,
      finalized: finalized.map(toFinalizedAttempt),
      unfinishedRegistrations: unfinished.length,
      hasActiveGrant: grant !== undefined,
      cycles: candidates.map(toCandidate),
    });
    return {
      student,
      levelId: level?.id ?? null,
      rule,
      evaluation,
      cycles: evaluation.cycles,
      unfinished,
    };
  }

  /** The rule and fee of a cycle: the exam's own rule, else the level's. */
  async feeFor(context: EligibilityContext, cycle: CycleCandidate | undefined) {
    const rule =
      cycle && context.levelId
        ? await resolveRule(
            this.deps.db,
            context.student.organization_id,
            context.levelId,
            cycle.examId,
          )
        : context.rule;
    const required = paymentRequired(rule);
    return {
      rule,
      fee: {
        amount: rule.reattemptFee,
        currency: cycle?.currency ?? DEFAULT_CURRENCY,
        required,
        free: !required,
      },
    };
  }

  async toDto(context: EligibilityContext): Promise<EligibilityDto> {
    const { evaluation } = context;
    const next = context.cycles[0];
    const { fee } = await this.feeFor(context, next);
    const active = context.unfinished[0];
    let activeRegistration: EligibilityDto['activeRegistration'] = null;
    if (active) {
      const payment = await new ReattemptRepository(this.deps.db).latestPayment(active.id);
      activeRegistration = {
        registrationId: active.id,
        status: registrationApiStatus({
          rowStatus: active.status,
          latestPaymentStatus: payment?.status ?? null,
          examCompleted: false,
        }),
      };
    }
    const last = evaluation.lastAttempt;
    return {
      eligible: evaluation.reasonCode === null,
      reasonCode: evaluation.reasonCode,
      message: evaluation.message,
      previousAttempts: evaluation.previousAttempts,
      maxAttempts: evaluation.maxAttempts,
      remainingAttempts: evaluation.remainingAttempts,
      coolingPeriod: {
        requiredDays: evaluation.cooling.requiredDays,
        completedDays: evaluation.cooling.completedDays,
        eligibleFrom: evaluation.cooling.eligibleFrom,
      },
      lastAttempt:
        last && evaluation.lastAttemptNumber
          ? {
              attemptNumber: evaluation.lastAttemptNumber,
              examName: last.examName,
              attemptDate: dayInZone(last.finishedAt, this.deps.timeZone),
              scorePercentage: last.percentage,
              result: last.resultState === 'NOT_PUBLISHED' ? 'PENDING' : last.resultState,
            }
          : null,
      nextEligibleExam: next
        ? {
            examId: next.examId,
            name: next.name,
            examDate: dayInZone(next.startsAt, this.deps.timeZone),
            registrationOpensAt: iso(next.registrationOpensAt),
            registrationDeadline: iso(next.registrationClosesAt),
          }
        : null,
      fee,
      activeRegistration,
      ruleVersion: context.rule.version,
    };
  }

  async cycleDtos(context: EligibilityContext, now: Date): Promise<CycleDto[]> {
    if (context.evaluation.reasonCode !== null) return [];
    const result: CycleDto[] = [];
    for (const cycle of context.cycles) {
      const { fee } = await this.feeFor(context, cycle);
      result.push({
        examId: cycle.examId,
        name: cycle.name,
        examDate: dayInZone(cycle.startsAt, this.deps.timeZone),
        startsAt: cycle.startsAt.toISOString(),
        registrationOpensAt: iso(cycle.registrationOpensAt),
        registrationDeadline: iso(cycle.registrationClosesAt),
        registrationOpen: registrationOpen(cycle, now),
        fee,
        eligible: true,
      });
    }
    return result;
  }

  /**
   * What the engagement campaigns need: whether the student is eligible for a re-attempt and the
   * cycles they could register for (not registered yet), nearest first. Empty when not eligible.
   */
  async upcomingCycles(studentId: string): Promise<{
    eligible: boolean;
    cycles: {
      examId: string;
      name: string;
      startsAt: Date;
      registrationOpensAt: Date | null;
      registrationClosesAt: Date | null;
    }[];
  }> {
    const student = await new ReattemptRepository(this.deps.db).findStudent(studentId);
    if (!student) return { eligible: false, cycles: [] };
    const context = await this.load(student, this.deps.db);
    if (context.evaluation.reasonCode !== null) return { eligible: false, cycles: [] };
    return {
      eligible: true,
      cycles: context.cycles.map((cycle) => ({
        examId: cycle.examId,
        name: cycle.name,
        startsAt: cycle.startsAt,
        registrationOpensAt: cycle.registrationOpensAt,
        registrationClosesAt: cycle.registrationClosesAt,
      })),
    };
  }

  /** What the improvement plan shows: whether a re-attempt is possible and for which exam. */
  async outlook(studentId: string): Promise<{
    possible: boolean;
    nextExamId: string | null;
    nextExamStartsAt: string | null;
  }> {
    const none = { possible: false, nextExamId: null, nextExamStartsAt: null };
    const student = await new ReattemptRepository(this.deps.db).findStudent(studentId);
    if (!student) return none;
    const context = await this.load(student, this.deps.db);
    const next = context.cycles[0];
    if (context.evaluation.reasonCode !== null || !next) return none;
    return {
      possible: true,
      nextExamId: next.examId,
      nextExamStartsAt: next.startsAt.toISOString(),
    };
  }
}

import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { EXAM_SYSTEM_REQUIREMENTS_SETTING } from '../system-settings/index.js';

import { ExamAttemptsRepository } from './exam-attempts.repository.js';
import type { AttemptSummary, NavigationModeName } from './exam-attempts.rules.js';
import {
  attemptsCheck,
  categoryCheck,
  type Checks,
  commonMarksPerQuestion,
  computeExpiresAt,
  consentCheck,
  DECLARATION_TEXT,
  defaultRequirements,
  EXAM_CONSENT_VERSION,
  failedCodes,
  failedDetails,
  feeCheck,
  GENERAL_INSTRUCTIONS,
  isEligible,
  levelCheck,
  levelKey,
  markingInstructions,
  mergeRequirements,
  MESSAGES,
  modeOfLevel,
  navigationSummary,
  overallStatus,
  passPercentage,
  prerequisiteState,
  proctoringSummary,
  reattemptFeeRequired,
  registrationCheck,
  scheduleCheck,
  SUBMISSION_RULES,
  summarizeAttempts,
  SYSTEM_CHECK_LIMIT_PER_HOUR,
} from './exam-attempts.rules.js';
import type {
  ConsentBody,
  ConsentResultDto,
  EligibilityDto,
  InstructionsDto,
  StartResultDto,
  SystemCheckBody,
  SystemCheckResultDto,
} from './exam-attempts.schemas.js';

export interface ExamAttemptsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** Reads the organization's override of the technical requirements. */
  readonly settings: TenantSettingsProvider;
  readonly now?: () => Date;
}

/** Where the request came from; stored with the consent and the attempt. */
export interface RequestMeta {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

type Student = NonNullable<Awaited<ReturnType<ExamAttemptsRepository['findStudent']>>>;
type Exam = NonNullable<Awaited<ReturnType<ExamAttemptsRepository['findVisibleExam']>>>;

interface Facts {
  readonly checks: Checks;
  readonly summary: AttemptSummary;
  readonly registrationId: string | null;
  /** The end of the student's slot, when the exam has slots and they have an open one. */
  readonly slotEndsAt: Date | null;
}

/**
 * Exam start eligibility (ADR 0022). `GET /eligibility` shows the checks; `POST /start` runs the
 * very same checks again inside a transaction (under a lock per student and exam) and only then
 * creates the attempt, with server-controlled start and expiry times. Nothing the client sends
 * (payment, category, level, time, consent, attempts) is trusted: it is all read from the
 * database. The signed-in session decides whose eligibility this is.
 */
export class ExamAttemptsService {
  constructor(private readonly deps: ExamAttemptsDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** The student and the exam, or the right error (404 for a missing or draft exam). */
  private async load(
    repository: ExamAttemptsRepository,
    principal: Principal,
    examId: string,
  ): Promise<{ student: Student; exam: Exam }> {
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    const exam = await repository.findVisibleExam(student.organization_id, examId);
    if (!exam) throw AppError.notFound('exam');
    return { student, exam };
  }

  /** Reads every fact from the database and evaluates all the checks. */
  private async gather(
    repository: ExamAttemptsRepository,
    student: Student,
    exam: Exam,
    now: Date,
    lockAttempts: boolean,
  ): Promise<Facts> {
    const [feePaid, registration, hasSlots, consent, attempts] = await Promise.all([
      repository.hasVerifiedRegistrationFee(student.user_id),
      repository.findRegistration(student.user_id, exam.id),
      repository.hasOpenSlots(exam.id),
      repository.hasConsent(student.user_id, exam.id, EXAM_CONSENT_VERSION),
      repository.attemptsOf(student.user_id, exam.id, lockAttempts),
    ]);
    const slot = registration?.slotId ? await repository.findSlot(registration.slotId) : undefined;
    const registrationSlot = slot
      ? { startsAt: slot.starts_at, endsAt: slot.ends_at, status: slot.status }
      : null;
    const sequence = exam.level_sequence;
    const prerequisite =
      sequence > 1
        ? prerequisiteState(
            await repository.resultsOfLevel(student.organization_id, student.user_id, sequence - 1),
          )
        : 'NONE';

    const summary = summarizeAttempts(attempts, now);
    const feeRequired = reattemptFeeRequired(Number(exam.fee_amount));
    // The re-attempt fee is looked up only when a re-attempt would otherwise be allowed.
    const reattemptFeePaid =
      feeRequired &&
      summary.running === null &&
      summary.completed > 0 &&
      summary.completed < exam.max_attempts &&
      registration !== undefined &&
      summary.lastCompletedAt !== null
        ? await repository.hasExamFeePaidAfter(registration.id, summary.lastCompletedAt)
        : false;

    const checks: Checks = {
      registrationFee: feeCheck(feePaid),
      registration: registrationCheck(registration?.status ?? null),
      category: categoryCheck({
        studentCategoryId: student.category_id,
        categoryStatus: student.category_status,
        examCategoryId: exam.category_id,
      }),
      levelProgression: levelCheck({ sequence, prerequisite }),
      schedule: scheduleCheck({
        examStatus: exam.status,
        startsAt: exam.starts_at,
        endsAt: exam.ends_at,
        now,
        examHasSlots: hasSlots,
        registrationSlot,
      }),
      consent: consentCheck(consent),
      previousAttempt: attemptsCheck({
        summary,
        maxAttempts: exam.max_attempts,
        feeRequired,
        reattemptFeePaid,
      }),
    };
    return {
      checks,
      summary,
      registrationId: registration?.id ?? null,
      slotEndsAt: hasSlots && registrationSlot ? registrationSlot.endsAt : null,
    };
  }

  /** The eligibility object shown by `GET /eligibility` and embedded in the instructions. */
  private async buildEligibility(
    repository: ExamAttemptsRepository,
    student: Student,
    exam: Exam,
    now: Date,
  ): Promise<EligibilityDto> {
    const { checks, summary } = await this.gather(repository, student, exam, now, false);
    const running = summary.running;
    return {
      eligible: isEligible(checks),
      examId: exam.id,
      examName: exam.title,
      level: levelKey(exam.level_code),
      levelName: exam.level_name,
      mode: modeOfLevel(exam.level_sequence),
      consentVersion: EXAM_CONSENT_VERSION,
      serverTime: now.toISOString(),
      attempt: {
        number: running ? running.attemptNumber : summary.nextNumber,
        used: summary.completed,
        max: exam.max_attempts,
        existing: running
          ? {
              attemptId: running.id,
              status: 'IN_PROGRESS',
              startedAt: running.startedAt.toISOString(),
              expiresAt: running.expiresAt.toISOString(),
            }
          : null,
      },
      checks,
    };
  }

  /** `GET /eligibility`: the checks, never an error for a failed one. Writes nothing. */
  async eligibility(principal: Principal, examId: string): Promise<EligibilityDto> {
    const repository = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(repository, principal, examId);
    return this.buildEligibility(repository, student, exam, this.now());
  }

  /**
   * `GET /instructions`: what the student reads before starting, taken from the exam's template
   * version (or the exam row without one), the declaration to accept, the technical requirements
   * the browser checks against (server defaults, optionally overridden per organization) and the
   * eligibility result, so one call renders the page. No questions, answers or explanations.
   */
  async instructions(principal: Principal, examId: string): Promise<InstructionsDto> {
    const repository = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(repository, principal, examId);
    const now = this.now();
    const [eligibility, template, override] = await Promise.all([
      this.buildEligibility(repository, student, exam, now),
      exam.template_version_id ? repository.templateOf(exam.template_version_id) : undefined,
      this.deps.settings.get(
        { organizationId: student.organization_id, schoolId: student.school_id },
        EXAM_SYSTEM_REQUIREMENTS_SETTING.key,
        EXAM_SYSTEM_REQUIREMENTS_SETTING.schema,
      ),
    ]);

    const sections = (template?.sections ?? []).map((section) => ({
      position: section.position,
      name: section.name,
      questionCount: section.question_count,
      durationMinutes: section.duration_minutes,
    }));
    const negativeMarking = template?.version.negative_marking_enabled ?? false;
    const marksPerWrong =
      negativeMarking && template?.version.negative_marks != null
        ? Number(template.version.negative_marks)
        : null;
    const navigationMode: NavigationModeName =
      template?.version.navigation_mode === 'LOCKED_SEQUENTIAL' ? 'LOCKED_SEQUENTIAL' : 'FREE';
    const totalMarks = template
      ? template.sections.reduce(
          (sum, section) => sum + section.question_count * Number(section.marks_per_question),
          0,
        )
      : Number(exam.total_marks);
    const overallPercentage =
      template?.version.overall_pass_percentage != null
        ? Number(template.version.overall_pass_percentage)
        : template
          ? null
          : passPercentage(
              exam.pass_marks === null ? null : Number(exam.pass_marks),
              Number(exam.total_marks),
            );

    return {
      examId: exam.id,
      examName: exam.title,
      level: levelKey(exam.level_code),
      levelName: exam.level_name,
      mode: modeOfLevel(exam.level_sequence),
      // What the attempt will actually get: the exam row's duration (the deadline uses it).
      durationMinutes: exam.duration_minutes,
      sections: sections.length,
      totalQuestions: template
        ? sections.reduce((sum, section) => sum + section.questionCount, 0)
        : null,
      sectionList: sections,
      markingScheme: {
        totalMarks: Math.round(totalMarks * 100) / 100,
        marksPerQuestion: commonMarksPerQuestion(
          (template?.sections ?? []).map((section) => Number(section.marks_per_question)),
        ),
        negativeMarking,
        negativeMarksPerWrongAnswer: marksPerWrong,
      },
      passing: { overallPercentage },
      navigation: { mode: navigationMode, summary: navigationSummary(navigationMode) },
      submissionRules: [...SUBMISSION_RULES],
      instructions: [
        ...markingInstructions(negativeMarking, marksPerWrong),
        ...GENERAL_INSTRUCTIONS,
      ],
      technicalRequirements: mergeRequirements(
        defaultRequirements(exam.proctoring_enabled),
        override,
      ),
      proctoring: {
        enabled: exam.proctoring_enabled,
        summary: proctoringSummary(exam.proctoring_enabled),
      },
      declaration: { version: EXAM_CONSENT_VERSION, text: DECLARATION_TEXT },
      eligibility,
    };
  }

  /**
   * `POST /consent`: records the student's acceptance of the current consent version with the
   * server's time and the request IP. Repeating it returns the existing record.
   */
  async consent(
    principal: Principal,
    examId: string,
    body: ConsentBody,
    meta: RequestMeta,
  ): Promise<ConsentResultDto> {
    const repository = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(repository, principal, examId);
    const relation = categoryCheck({
      studentCategoryId: student.category_id,
      categoryStatus: student.category_status,
      examCategoryId: exam.category_id,
    });
    if (!relation.passed) {
      throw new AppError('NOT_ELIGIBLE', { message: MESSAGES.categoryFailed });
    }
    // A client that read an older declaration must reload it: accepting it would record a lie.
    if (body.consentVersion !== undefined && body.consentVersion !== EXAM_CONSENT_VERSION) {
      throw new AppError('CONFLICT', {
        details: [
          {
            field: 'consentVersion',
            issue: 'The declaration was updated. Reload the page and read it again.',
          },
        ],
      });
    }
    const { acceptedAt, created } = await repository.recordConsent({
      organizationId: student.organization_id,
      studentId: student.user_id,
      examId: exam.id,
      version: EXAM_CONSENT_VERSION,
      ip: meta.ip,
    });
    if (created) {
      await this.deps.audit.record({
        action: 'exam-attempts.consent.recorded',
        outcome: 'success',
        resource: { type: 'exam', id: exam.id },
        metadata: { consentVersion: EXAM_CONSENT_VERSION },
      });
    }
    return {
      consentRecorded: true,
      consentVersion: EXAM_CONSENT_VERSION,
      recordedAt: acceptedAt.toISOString(),
      acceptedAt: acceptedAt.toISOString(),
    };
  }

  /**
   * `POST /system-check`: stores what the browser reported for one run of the pre-exam checks.
   * Advisory only: the server cannot verify it, never uses it to authorize, and `start` does not
   * require it. Idempotent per check session; a student may record at most
   * `SYSTEM_CHECK_LIMIT_PER_HOUR` runs per exam per hour.
   */
  async systemCheck(
    principal: Principal,
    examId: string,
    body: SystemCheckBody,
    meta: RequestMeta,
  ): Promise<{ result: SystemCheckResultDto; created: boolean }> {
    const reader = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(reader, principal, examId);
    const now = this.now();
    const overall = overallStatus(body.results);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new ExamAttemptsRepository(trx);
      await repository.lockSystemCheck(student.user_id, exam.id);
      const existing = await repository.findSystemCheck(
        student.user_id,
        exam.id,
        body.checkSessionId,
      );
      // The same run reported again: the stored row is the answer, nothing is written twice.
      if (existing)
        return {
          overall: existing.overall_status,
          recordedAt: existing.created_at,
          created: false,
        };
      const since = new Date(now.getTime() - 60 * 60_000);
      if (
        (await repository.countSystemChecksSince(student.user_id, exam.id, since)) >=
        SYSTEM_CHECK_LIMIT_PER_HOUR
      ) {
        throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': '600' } });
      }
      const recordedAt = await repository.insertSystemCheck({
        organizationId: student.organization_id,
        studentId: student.user_id,
        examId: exam.id,
        checkSessionId: body.checkSessionId,
        overallStatus: overall,
        results: body.results,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return { overall, recordedAt, created: true };
    });

    if (outcome.created) {
      await this.deps.audit.record({
        action: 'exam-attempts.system-check.recorded',
        outcome: 'success',
        resource: { type: 'exam', id: exam.id },
        metadata: { overallStatus: outcome.overall },
      });
    }
    return {
      created: outcome.created,
      result: {
        recorded: true,
        checkSessionId: body.checkSessionId,
        overallStatus: outcome.overall,
        recordedAt: outcome.recordedAt.toISOString(),
      },
    };
  }

  /**
   * `POST /start`: re-checks everything under a per-student-and-exam lock, then creates the
   * attempt (201) or returns the running one (200). A failed check is a 403 with every failed
   * check in `details`, and nothing is created.
   */
  async start(
    principal: Principal,
    examId: string,
    meta: RequestMeta,
  ): Promise<{ attempt: StartResultDto; created: boolean }> {
    const reader = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(reader, principal, examId);
    const now = this.now();
    const level = levelKey(exam.level_code);

    const toDto = (
      attempt: { id: string; attemptNumber: number; startedAt: Date; expiresAt: Date },
      resumed: boolean,
    ): StartResultDto => ({
      attemptId: attempt.id,
      examId: exam.id,
      level,
      status: 'IN_PROGRESS',
      startedAt: attempt.startedAt.toISOString(),
      expiresAt: attempt.expiresAt.toISOString(),
      attemptNumber: attempt.attemptNumber,
      resumed,
    });

    let outcome;
    try {
      outcome = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ExamAttemptsRepository(trx);
        await repository.lockStart(student.user_id, exam.id);
        const facts = await this.gather(repository, student, exam, now, true);
        // A running attempt past its deadline is closed by the server whatever happens next.
        await repository.closeExpired(facts.summary.expiredIds);
        if (!isEligible(facts.checks)) return { kind: 'refused' as const, checks: facts.checks };
        if (facts.summary.running) {
          return { kind: 'resumed' as const, running: facts.summary.running };
        }
        if (!exam.ends_at || !facts.registrationId) {
          // Unreachable when the checks passed; refuse rather than invent a deadline.
          return { kind: 'refused' as const, checks: facts.checks };
        }
        const expiresAt = computeExpiresAt({
          now,
          durationMinutes: exam.duration_minutes,
          examEndsAt: exam.ends_at,
          slotEndsAt: facts.slotEndsAt,
        });
        const inserted = await repository.insertAttempt({
          organizationId: student.organization_id,
          schoolId: student.school_id,
          examId: exam.id,
          studentId: student.user_id,
          registrationId: facts.registrationId,
          attemptNumber: facts.summary.nextNumber,
          startedAt: now,
          expiresAt,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
        return {
          kind: 'started' as const,
          attempt: { ...inserted, attemptNumber: facts.summary.nextNumber },
        };
      });
    } catch (error) {
      // Another sitting was created by something else in between: return it, never a duplicate.
      if (uniqueViolationConstraint(error) === 'uq_exam_attempts_one_in_progress') {
        const running = summarizeAttempts(
          await reader.attemptsOf(student.user_id, exam.id),
          this.now(),
        ).running;
        if (running) return { attempt: toDto(running, true), created: false };
      }
      throw error;
    }

    if (outcome.kind === 'refused') {
      await this.deps.audit.record({
        action: 'exam-attempts.start.refused',
        outcome: 'denied',
        resource: { type: 'exam', id: exam.id },
        metadata: { failedChecks: failedCodes(outcome.checks) },
      });
      throw new AppError('EXAM_NOT_ELIGIBLE', { details: failedDetails(outcome.checks) });
    }
    if (outcome.kind === 'resumed') {
      return { attempt: toDto(outcome.running, true), created: false };
    }
    await this.deps.audit.record({
      action: 'exam-attempts.started',
      outcome: 'success',
      resource: { type: 'exam-attempt', id: outcome.attempt.id },
      metadata: { examId: exam.id, attemptNumber: outcome.attempt.attemptNumber },
    });
    return { attempt: toDto(outcome.attempt, false), created: true };
  }
}

import type { Kysely } from 'kysely';

import { CacheKeys, type CacheService, type CacheTtlPolicy } from '../../common/cache/index.js';
import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { AuditInput, Auditor } from '../../observability/audit/audit-service.js';
<<<<<<< Updated upstream
import { consumeSnapshot, takePaperForAttempt } from '../exam-runner/exam-paper.js';
=======
import {
  type GateResult,
  identityGateForStart,
  linkIdentityVerification,
  loadIdentityConfig,
} from '../exam-identity/index.js';
import { composeAttemptQuestions } from '../exam-runner/exam-runner.composer.js';
>>>>>>> Stashed changes
import { finalizeExamAttempt, recordAudit } from '../exam-runner/exam-submission.js';
import { resolveConcurrentSessionPolicy } from '../exams/index.js';
import { LevelEligibilityService, targetExamState } from '../level-eligibility/index.js';
import {
  DEFAULT_PROCTORING_POLICY,
  DEFAULT_RESUME_POLICY,
  EXAM_PROCTORING_POLICY_SETTING,
  EXAM_RESUME_POLICY_SETTING,
  EXAM_SYSTEM_REQUIREMENTS_SETTING,
} from '../system-settings/index.js';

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
  examFeeCheck,
  examFeeRequired,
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
  LevelInvitationDto,
  ReattemptEligibilityDto,
  StartBody,
  StartResultDto,
  SystemCheckBody,
  SystemCheckResultDto,
} from './exam-attempts.schemas.js';
import { buildRulesSnapshot } from './rules-snapshot.js';

export interface ExamAttemptsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** Reads the organization's override of the technical requirements. */
  readonly settings: TenantSettingsProvider;
  /** The organization time zone (the receipt email of an attempt closed here shows it). */
  readonly timeZone: string;
  /** Distributed cache for the exam configuration (docs/caching.md); optional in tests. */
  readonly cache?: CacheService;
  readonly cacheTtl?: CacheTtlPolicy;
  readonly now?: () => Date;
}

/** Where the request came from; stored with the consent and the attempt. */
export interface RequestMeta {
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** Browser device hash (X-Device-Fingerprint), when the browser sent one. */
  readonly fingerprint?: string | null;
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
  /** Creates the missing next-level eligibility of a student (self-healing, docs/level-eligibility-api.md). */
  private readonly levels: LevelEligibilityService;

  constructor(private readonly deps: ExamAttemptsDeps) {
    this.levels = new LevelEligibilityService({
      db: deps.db,
      audit: deps.audit,
      timeZone: deps.timeZone,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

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

  /**
   * The exam's template configuration (sections, marking, navigation), cache-aside under the
   * exam's config version: an exam edit bumps the version (database trigger), so a cached entry
   * can never outlive the configuration it was read from. Published template versions are
   * immutable, and the exam row itself (status, window) is always read from PostgreSQL.
   */
  private async templateConfig(repository: ExamAttemptsRepository, exam: Exam) {
    const versionId = exam.template_version_id;
    if (!versionId) return undefined;
    const load = async () => {
      const template = await repository.templateOf(versionId);
      return template ? { templateVersionId: versionId, ...template } : null;
    };
    const { cache, cacheTtl } = this.deps;
    const cached =
      cache && cacheTtl
        ? await cache.getOrSet(CacheKeys.examConfig(exam.id, exam.config_version), load, {
            ttlSeconds: cacheTtl.examConfig,
            lock: true,
          })
        : await load();
    // The version key already pins it; this guards against a corrupted entry only.
    if (cached && cached.templateVersionId !== versionId) return (await load()) ?? undefined;
    return cached ?? undefined;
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
    // A level above the first needs an eligibility record for this exam. When the student is
    // entitled to one that was not created yet (a failed hook, a late-scheduled exam), it is
    // created now, in this same transaction, so the check never depends on timing.
    let eligibility =
      sequence > 1 ? await repository.findLevelEligibility(student.user_id, exam.id, now) : null;
    if (sequence > 1 && eligibility === null) {
      const healed = await this.levels.ensureForStudent(
        repository.db,
        {
          userId: student.user_id,
          organizationId: student.organization_id,
          categoryId: student.category_id,
        },
        { examId: exam.id, levelCode: exam.level_code },
      );
      if (healed)
        eligibility = await repository.findLevelEligibility(student.user_id, exam.id, now);
    }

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

    const examFeeDue = examFeeRequired({
      sequence,
      flag: exam.fee_required_for_first_attempt,
      feeAmount: Number(exam.fee_amount),
      completedAttempts: summary.completed,
      running: summary.running !== null,
    });
    const examFeePaid =
      examFeeDue && registration ? await repository.hasVerifiedExamFee(registration.id) : false;

    const checks: Checks = {
      registrationFee: feeCheck(feePaid),
      registration: registrationCheck(registration?.status ?? null),
      examFee: examFeeCheck({ required: examFeeDue, paid: examFeePaid }),
      category: categoryCheck({
        studentCategoryId: student.category_id,
        categoryStatus: student.category_status,
        examCategoryId: exam.category_id,
      }),
      levelProgression: levelCheck({ sequence, prerequisite, eligibility }),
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
    const [eligibility, template, override, policies] = await Promise.all([
      this.buildEligibility(repository, student, exam, now),
      this.templateConfig(repository, exam),
      this.deps.settings.get(
        { organizationId: student.organization_id, schoolId: student.school_id },
        EXAM_SYSTEM_REQUIREMENTS_SETTING.key,
        EXAM_SYSTEM_REQUIREMENTS_SETTING.schema,
      ),
      this.policiesOf(repository, student, exam),
    ]);
    const requirements = mergeRequirements(defaultRequirements(exam.proctoring_enabled), override);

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
      technicalRequirements: requirements,
      fullscreenRequired: requirements.fullscreen === 'REQUIRED',
      resumePolicy: {
        enabled: policies.resumePolicy.enabled,
        maxResumes: policies.resumePolicy.maxResumes,
        allowNewTabResume: policies.resumePolicy.allowNewTabResume,
        allowBrowserRestart: policies.resumePolicy.allowBrowserRestart,
      },
      proctoring: {
        enabled: exam.proctoring_enabled,
        summary: proctoringSummary(exam.proctoring_enabled),
        policy: {
          maxViolations: policies.proctoringPolicy.enabled
            ? policies.proctoringPolicy.maxViolations
            : null,
        },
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
    const {
      id: consentId,
      acceptedAt,
      created,
    } = await repository.recordConsent({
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
      consentId,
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

  /** The resume and proctoring policies in force for the exam, as they are captured at start. */
  private async policiesOf(repository: ExamAttemptsRepository, student: Student, exam: Exam) {
    const scope = { organizationId: student.organization_id, schoolId: student.school_id };
    const [
      templateResume,
      organizationResume,
      templateProctoring,
      organizationProctoring,
      violationRules,
    ] = await Promise.all([
      exam.template_version_id ? repository.templateResumePolicy(exam.template_version_id) : null,
      this.deps.settings.get(
        scope,
        EXAM_RESUME_POLICY_SETTING.key,
        EXAM_RESUME_POLICY_SETTING.schema,
      ),
      exam.template_version_id
        ? repository.templateProctoringPolicy(exam.template_version_id)
        : null,
      this.deps.settings.get(
        scope,
        EXAM_PROCTORING_POLICY_SETTING.key,
        EXAM_PROCTORING_POLICY_SETTING.schema,
      ),
      exam.template_version_id ? repository.templateViolationRules(exam.template_version_id) : null,
    ]);
    return {
      resumePolicy: templateResume ?? organizationResume ?? DEFAULT_RESUME_POLICY,
      proctoringPolicy: templateProctoring ?? organizationProctoring ?? DEFAULT_PROCTORING_POLICY,
<<<<<<< Updated upstream
=======
      // The template's own rules win over the simple policy (docs/proctoring-rules-api.md).
      violationRules,
>>>>>>> Stashed changes
    };
  }

  /**
   * The optional `consentId` and `systemCheckId` of a start request: when sent they must be this
   * student's for this exam, and a FAILED system check refuses the start (the check is otherwise
   * advisory and never required).
   */
  private async checkReferences(
    repository: ExamAttemptsRepository,
    student: Student,
    exam: Exam,
    body: StartBody,
  ): Promise<void> {
    const details: { field: string; issue: string }[] = [];
    if (
      body.consentId !== undefined &&
      !(await repository.consentBelongsTo(body.consentId, student.user_id, exam.id))
    ) {
      details.push({
        field: 'consentId',
        issue: 'This consent was not recorded for you and this exam.',
      });
    }
    if (body.systemCheckId !== undefined) {
      const check = await repository.findSystemCheck(student.user_id, exam.id, body.systemCheckId);
      if (!check) {
        details.push({
          field: 'systemCheckId',
          issue: 'This system check was not recorded for you and this exam.',
        });
      } else if (check.overall_status === 'FAILED') {
        throw new AppError('EXAM_NOT_ELIGIBLE', {
          details: [
            {
              field: 'SYSTEM_CHECK',
              issue: 'Your system check failed. Fix the issues and run the check again.',
            },
          ],
        });
      }
    }
    if (details.length > 0) throw AppError.validation(details);
  }

  /**
   * `GET /student/exams/level-1/reattempt-eligibility` (docs/student-result-api.md): whether the
   * student may try their latest Level 1 exam again, with the attempts left and the re-attempt fee.
   * Built from the same checks as `GET /:examId/eligibility`; starting still re-checks everything.
   */
  async reattemptEligibility(principal: Principal): Promise<ReattemptEligibilityDto> {
    const repository = new ExamAttemptsRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    const examId = await repository.latestFinishedExamOfLevel(
      student.organization_id,
      student.user_id,
      1,
    );
    const exam = examId
      ? await repository.findVisibleExam(student.organization_id, examId)
      : undefined;
    if (!exam) {
      return {
        eligible: false,
        reason: 'NO_LEVEL_1_ATTEMPT',
        message: 'You have not completed a Level 1 exam yet.',
        exam: null,
        attempts: null,
        fee: null,
      };
    }

    const now = this.now();
    const [{ checks, summary }, results] = await Promise.all([
      this.gather(repository, student, exam, now, false),
      repository.resultsOfLevel(student.organization_id, student.user_id, 1),
    ]);
    const feeRequired = reattemptFeeRequired(Number(exam.fee_amount));
    const used = summary.completed;
    const base = {
      exam: {
        examId: exam.id,
        name: exam.title,
        level: levelKey(exam.level_code),
        levelName: exam.level_name,
        examCycle: null,
        startsAt: exam.starts_at ? exam.starts_at.toISOString() : null,
        endsAt: exam.ends_at ? exam.ends_at.toISOString() : null,
      },
      attempts: { used, max: exam.max_attempts, remaining: Math.max(0, exam.max_attempts - used) },
      fee: {
        required: feeRequired,
        amount: Number(exam.fee_amount),
        currency: exam.currency,
        // The previous-attempt check passes for a fee-charging exam only once the fee is paid.
        paid: feeRequired && summary.running === null && checks.previousAttempt.passed,
      },
    };
    const answer = (
      reason: ReattemptEligibilityDto['reason'],
      message: string,
    ): ReattemptEligibilityDto => ({ eligible: reason === null, reason, message, ...base });

    const prerequisite = prerequisiteState(results);
    if (prerequisite === 'QUALIFIED') {
      return answer('ALREADY_QUALIFIED', 'You have already qualified at Level 1.');
    }
    if (prerequisite !== 'NOT_QUALIFIED') {
      return answer('RESULT_NOT_PUBLISHED', 'Your Level 1 result has not been published yet.');
    }
    if (summary.running) {
      return answer('ATTEMPT_IN_PROGRESS', 'You have an attempt in progress. Open the exam to resume it.');
    }
    if (used >= exam.max_attempts) {
      return answer('NO_ATTEMPTS_LEFT', 'You have used all the attempts allowed for this exam.');
    }
    // Before the window or outside the own slot the student can still prepare; a closed,
    // cancelled or unpublished exam cannot be re-attempted.
    const schedule = checks.schedule;
    if (!schedule.passed && schedule.code !== 'BEFORE_WINDOW' && schedule.code !== 'WRONG_SLOT') {
      return answer('EXAM_CLOSED', schedule.message);
    }
    return answer(
      null,
      feeRequired && !base.fee.paid
        ? 'You can re-attempt this exam after paying the re-attempt fee.'
        : 'You can re-attempt this exam.',
    );
  }

  /**
   * `GET /student/exams/level-N`: the invitation to the exam of the next level, or why there is
   * none (docs/level-eligibility-api.md, decision 8). Only the student's own data is read.
   */
  async levelInvitation(principal: Principal, sequence: number): Promise<LevelInvitationDto> {
    const repository = new ExamAttemptsRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    const invitation = await this.levels.invitationForLevel(principal.userId, sequence);
    if (invitation.kind === 'NOT_ELIGIBLE') {
      return { eligible: false, reason: invitation.reason, message: invitation.message };
    }
    const exam = await repository.findVisibleExam(student.organization_id, invitation.examId);
    if (!exam) {
      return {
        eligible: false,
        reason: 'NO_EXAM_SCHEDULED',
        message: 'You are qualified. No exam for this level is scheduled yet.',
      };
    }
    const now = this.now();
    const [eligibility, registration, hasSlots] = await Promise.all([
      this.buildEligibility(repository, student, exam, now),
      repository.findRegistration(student.user_id, exam.id),
      repository.hasOpenSlots(exam.id),
    ]);
    const slot = registration?.slotId ? await repository.findSlot(registration.slotId) : undefined;
    const feeRequired =
      exam.level_sequence >= 2 &&
      exam.fee_required_for_first_attempt &&
      Number(exam.fee_amount) > 0;
    const feePaid =
      !feeRequired || (registration ? await repository.hasVerifiedExamFee(registration.id) : false);
    return {
      eligible: true,
      status: invitation.status,
      level: levelKey(exam.level_code),
      levelName: exam.level_name,
      eligibilityId: invitation.eligibilityId,
      qualifiedAt: invitation.qualifiedAt?.toISOString() ?? null,
      expiresAt: invitation.expiresAt?.toISOString() ?? null,
      exam: {
        examId: exam.id,
        level: levelKey(exam.level_code),
        levelName: exam.level_name,
        name: exam.title,
        status: targetExamState(
          { status: exam.status, startsAt: exam.starts_at, endsAt: exam.ends_at },
          now,
        ),
        startAt: exam.starts_at?.toISOString() ?? null,
        endAt: exam.ends_at?.toISOString() ?? null,
        durationMinutes: exam.duration_minutes,
        mode: modeOfLevel(exam.level_sequence),
        slot: slot
          ? {
              slotId: slot.id,
              startsAt: slot.starts_at.toISOString(),
              endsAt: slot.ends_at.toISOString(),
              label: slot.label,
            }
          : null,
        feeAmount: Number(exam.fee_amount).toFixed(2),
        feeRequired,
        feePaid,
        registrationStatus: registration?.status ?? null,
        needsSlot: hasSlots && !registration?.slotId,
      },
      eligibility,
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
    body: StartBody = { consentConfirmed: true },
  ): Promise<{ attempt: StartResultDto; created: boolean }> {
    const reader = new ExamAttemptsRepository(this.deps.db);
    const { student, exam } = await this.load(reader, principal, examId);
    const now = this.now();
    const level = levelKey(exam.level_code);
    await this.checkReferences(reader, student, exam, body);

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

    // The policies in force are captured on the attempt: later edits never change a running exam.
<<<<<<< Updated upstream
    const { resumePolicy, proctoringPolicy } = await this.policiesOf(reader, student, exam);
    const concurrentSessionPolicy = await resolveConcurrentSessionPolicy(this.deps.settings, {
      organizationId: student.organization_id,
      schoolId: student.school_id,
    });
=======
    const { resumePolicy, proctoringPolicy, violationRules } = await this.policiesOf(
      reader,
      student,
      exam,
    );
    // Pre-exam identity verification (docs/exam-identity-verification-api.md): decided under the
    // same lock as the attempt, so a selfie submitted meanwhile cannot slip past it.
    const identityConfig = await loadIdentityConfig(
      this.deps.settings,
      { organizationId: student.organization_id, schoolId: student.school_id },
      exam.proctoring_enabled,
    );
>>>>>>> Stashed changes
    const closed: AuditInput[] = [];

    let outcome;
    try {
      outcome = await withTransaction(this.deps.db, async (trx) => {
        const repository = new ExamAttemptsRepository(trx);
        await repository.lockStart(student.user_id, exam.id);
        const facts = await this.gather(repository, student, exam, now, true);
        // A running attempt past its deadline is closed by the server whatever happens next, by
        // the same finalization flow as everything else (submission, receipt, evaluation).
        for (const expiredId of facts.summary.expiredIds) {
          const finalized = await finalizeExamAttempt(trx, {
            attemptId: expiredId,
            submissionType: 'TIMEOUT',
            actor: { type: 'SYSTEM', id: null },
            now,
            timeZone: this.deps.timeZone,
          });
          if (finalized?.created) closed.push(...finalized.audit);
        }
        if (!isEligible(facts.checks)) return { kind: 'refused' as const, checks: facts.checks };
        if (facts.summary.running) {
          return { kind: 'resumed' as const, running: facts.summary.running };
        }
        if (!exam.ends_at || !facts.registrationId) {
          // Unreachable when the checks passed; refuse rather than invent a deadline.
          return { kind: 'refused' as const, checks: facts.checks };
        }
        const identity = await identityGateForStart(
          trx,
          identityConfig,
          student.user_id,
          exam.id,
          now,
        );
        if (!identity.canStart) return { kind: 'identity' as const, identity };
        const expiresAt = computeExpiresAt({
          now,
          durationMinutes: exam.duration_minutes,
          examEndsAt: exam.ends_at,
          slotEndsAt: facts.slotEndsAt,
        });
        // The pre-generated (or shared) paper when there is a valid one, else one composed now.
        // Either way it is stored before the attempt exists (docs/caching.md "Exam papers").
        const paper = await takePaperForAttempt(trx, {
          organizationId: student.organization_id,
          examId: exam.id,
          categoryId: exam.category_id,
          examLevelId: exam.exam_level_id,
          templateVersionId: exam.template_version_id,
          studentId: student.user_id,
          paperVersion: exam.paper_version,
        });
        if (!paper) throw new AppError('EXAM_NOT_READY');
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
          deviceFingerprint: meta.fingerprint ?? null,
          concurrentSessionPolicy,
          resumePolicy,
          proctoringPolicy,
          violationRules,
          rulesSnapshot: buildRulesSnapshot({
            template: exam.template_version_id
              ? ((await repository.templateForSnapshot(exam.template_version_id)) ?? null)
              : null,
            durationMinutes: exam.duration_minutes,
            answerKeyVersion: exam.answer_key_version,
            proctoringPolicy,
            resumePolicy,
            now,
          }),
          paperSnapshotId: paper.snapshot.snapshotId,
        });
<<<<<<< Updated upstream
        await repository.insertAttemptQuestions(inserted.id, paper.snapshot.questions);
        if (paper.consume) await consumeSnapshot(trx, paper.snapshot.snapshotId, inserted.id);
=======
        await repository.insertAttemptQuestions(inserted.id, composed);
        // The selfie and ID card evidence now belong to this attempt.
        await linkIdentityVerification(trx, student.user_id, exam.id, inserted.id);
>>>>>>> Stashed changes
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

    await recordAudit(this.deps.audit, closed);

    if (outcome.kind === 'refused') {
      await this.deps.audit.record({
        action: 'exam-attempts.start.refused',
        outcome: 'denied',
        resource: { type: 'exam', id: exam.id },
        metadata: { failedChecks: failedCodes(outcome.checks) },
      });
      throw new AppError('EXAM_NOT_ELIGIBLE', { details: failedDetails(outcome.checks) });
    }
    if (outcome.kind === 'identity') throw await this.identityRefused(exam.id, outcome.identity);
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

  /** The start refused by the identity checks: audited, then a 403 that names each blocker. */
  private async identityRefused(examId: string, identity: GateResult): Promise<AppError> {
    await this.deps.audit.record({
      action: 'exam-attempts.start.refused',
      outcome: 'denied',
      resource: { type: 'exam', id: examId },
      metadata: { failedChecks: identity.blockers.map((blocker) => blocker.code) },
    });
    return new AppError('EXAM_NOT_ELIGIBLE', {
      details: identity.blockers.map((blocker) => ({
        field: blocker.code === 'ID_CARD_REQUIRED' ? 'ID_CARD' : 'IDENTITY_VERIFICATION',
        issue: blocker.message,
      })),
    });
  }
}

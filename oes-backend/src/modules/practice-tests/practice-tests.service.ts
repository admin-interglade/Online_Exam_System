import { randomUUID } from 'node:crypto';

import type { Kysely, Transaction } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS,
  DEFAULT_PRACTICE_DAILY_LIMIT,
  DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT,
  PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING,
  PRACTICE_DAILY_LIMIT_SETTING,
  PRACTICE_VISITOR_DAILY_LIMIT_SETTING,
} from '../system-settings/index.js';

import {
  type PracticeOwner,
  type PracticePoolFilter,
  PracticeTestsRepository,
} from './practice-tests.repository.js';
import {
  accuracyPercentage,
  compareTopics,
  effectiveDailyLimit,
  isNumericCorrect,
  isNumericKey,
  isoInTimeZone,
  limitState,
  newVisitorToken,
  parseNumeric,
  type PracticeQuestionType,
  questionSecondsLeft,
  scorePercentage,
  secondsLeft,
  sha256Hex,
  testShape,
  TOPIC_STRONG_ACCURACY,
  TOPIC_WEAK_ACCURACY,
  topicLevel,
  UNSTARTED_ATTEMPT_TTL_MS,
} from './practice-tests.rules.js';
import type {
  AnalyticsDto,
  AnswerBody,
  AttemptDto,
  CreateAttemptBody,
  CreatedAttemptDto,
  PracticeInfoDto,
  PracticeQuery,
  ResultDto,
  ResultHistoryItemDto,
  ResultSummaryDto,
  ReviewDto,
  RunnerQuestionDto,
  StudentAnalyticsQuery,
  StudentResultsQuery,
  StudyMaterialDto,
} from './practice-tests.schemas.js';

export interface PracticeTestsDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly settings: TenantSettingsProvider;
  /** The organization's time zone: it decides when the daily count resets. */
  readonly timeZone: string;
  /** The organization visitors read the configuration of. */
  readonly publicOrganizationId: string | null;
  readonly clock?: () => Date;
}

/**
 * A practice test of an improvement plan (docs/improvement-plan-api.md, decision 7): the same
 * attempt, runner and scoring as any practice test, with the questions drawn from a narrower pool
 * and the attempt linked to the plan's test.
 */
export interface ImprovementPracticeStart {
  readonly improvementTestId: string;
  readonly title: string;
  readonly questionCount: number;
  readonly durationSeconds: number;
  /** Fewer eligible questions than this makes the test unavailable. */
  readonly minimumQuestions: number;
  readonly filter: PracticePoolFilter;
}

type Trx = Transaction<Database>;
type AttemptRow = NonNullable<Awaited<ReturnType<PracticeTestsRepository['findAttempt']>>>;

const conflict = (message: string) => AppError.conflict(message);

/** Study materials listed with a review or the analytics. */
const RELATED_MATERIALS_LIMIT = 10;

/** Points of the score trend. */
const TREND_LIMIT = 50;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Materials with an https link only; the database already forbids other schemes. */
function toStudyMaterials(
  materials: readonly {
    id: string;
    title: string;
    description: string | null;
    material_type: string;
    external_url: string | null;
  }[],
): StudyMaterialDto[] {
  return materials.flatMap((material) =>
    material.external_url && /^https:\/\//.test(material.external_url)
      ? [
          {
            id: material.id,
            title: material.title,
            description: material.description,
            materialType: material.material_type,
            url: material.external_url,
          },
        ]
      : [],
  );
}

/** The owner an attempt row belongs to (for re-reading a row the caller already owns). */
function ownerOfRow(row: AttemptRow): PracticeOwner {
  return row.student_id !== null
    ? { kind: 'student', userId: row.student_id }
    : { kind: 'visitor', tokenHash: row.visitor_token_hash ?? '' };
}

/**
 * Practice tests for students: the public configuration (`GET /practice`), the attempt runner
 * and the daily limit. The student is always the signed-in session. Correct answers never leave
 * the server before the attempt is COMPLETED.
 */
export class PracticeTestsService {
  constructor(private readonly deps: PracticeTestsDeps) {}

  private now(): Date {
    return (this.deps.clock ?? (() => new Date()))();
  }

  /** The organization default limit (System Settings), never a constant in the request path. */
  private async defaultLimit(tenant: { organizationId: string; schoolId: string | null }) {
    const stored = await this.deps.settings.get(
      tenant,
      PRACTICE_DAILY_LIMIT_SETTING.key,
      PRACTICE_DAILY_LIMIT_SETTING.schema,
    );
    return stored?.limit ?? DEFAULT_PRACTICE_DAILY_LIMIT;
  }

  /** `GET /practice`: the test configuration and, for a student, today's allowance. */
  async info(principal: Principal | null, query: PracticeQuery): Promise<PracticeInfoDto> {
    const repository = new PracticeTestsRepository(this.deps.db);
    const now = this.now();
    const base = { testType: 'PRACTICE' as const, timeZone: this.deps.timeZone };
    const blankLimits = {
      defaultDailyLimit: null,
      dailyLimit: null,
      attemptsUsedToday: null,
      remainingAttempts: null,
      limitReached: null,
      resetAt: null,
      activeAttemptId: null,
    };

    const account = principal?.roles.includes('STUDENT') ? principal : null;
    if (!account) {
      // Visitors (and staff) see the configuration only; nothing about limits or usage.
      const organizationId = principal?.tenant?.organizationId ?? this.deps.publicOrganizationId;
      if (!organizationId) throw new AppError('SERVICE_UNAVAILABLE');
      const category = query.categoryId
        ? await repository.findCategory(organizationId, query.categoryId)
        : undefined;
      if (query.categoryId && !category?.is_active) throw AppError.notFound('category');
      const config = category
        ? await repository.findConfig(organizationId, category.id)
        : undefined;
      const shape = testShape(config);
      // A visitor may start once they have chosen a category with enough questions. Staff are
      // neither students nor visitors: they cannot practise.
      let blocked: PracticeInfoDto['startBlockedReason'] = null;
      if (principal) blocked = 'STUDENT_ACCOUNT_REQUIRED';
      else if (!category) blocked = 'NO_CATEGORY';
      else if ((await repository.poolSize(organizationId, category.id)) < shape.totalQuestions) {
        blocked = 'NOT_ENOUGH_QUESTIONS';
      }
      return {
        ...base,
        ...blankLimits,
        audience: 'VISITOR',
        categoryId: category?.id ?? null,
        categoryName: category?.name ?? null,
        ...shape,
        canStart: blocked === null,
        startBlockedReason: blocked,
      };
    }

    const student = await repository.findStudent(account.userId);
    if (!student) throw AppError.forbidden();
    const tenant = { organizationId: student.organization_id, schoolId: student.school_id };
    const categoryId = query.categoryId ?? student.category_id;
    if (query.categoryId && query.categoryId !== student.category_id) {
      throw AppError.forbidden('This category is not available to you.', 'practice-other-category');
    }
    const category = categoryId
      ? await repository.findCategory(tenant.organizationId, categoryId)
      : undefined;
    const config = category
      ? await repository.findConfig(tenant.organizationId, category.id)
      : undefined;
    const shape = testShape(config);
    const defaultLimit = await this.defaultLimit(tenant);
    const window = await repository.dayWindow(now, this.deps.timeZone);
    const used = await repository.countStarted(student.user_id, window.start, window.end);
    const state = limitState(used, effectiveDailyLimit(defaultLimit, config));
    const open = category
      ? await repository.findOpenAttempt(student.user_id, category.id)
      : undefined;

    let blocked: PracticeInfoDto['startBlockedReason'] = null;
    if (student.account_status !== 'ACTIVE') blocked = 'ACCOUNT_NOT_ACTIVE';
    else if (!category?.is_active) blocked = 'NO_CATEGORY';
    else if (!open && state.limitReached) blocked = 'DAILY_LIMIT_REACHED';
    else if (
      !open &&
      (await repository.poolSize(tenant.organizationId, category.id)) < shape.totalQuestions
    ) {
      blocked = 'NOT_ENOUGH_QUESTIONS';
    }
    return {
      ...base,
      audience: 'STUDENT',
      categoryId: category?.id ?? null,
      categoryName: category?.name ?? null,
      ...shape,
      canStart: blocked === null,
      startBlockedReason: blocked,
      defaultDailyLimit: defaultLimit,
      dailyLimit: state.dailyLimit,
      attemptsUsedToday: state.attemptsUsedToday,
      remainingAttempts: state.remainingAttempts,
      limitReached: state.limitReached,
      resetAt: isoInTimeZone(window.end, this.deps.timeZone),
      activeAttemptId: open?.id ?? null,
    };
  }

  /** Questions of an attempt as the runner may see them: no keys, no explanations. */
  private async runnerQuestions(
    repository: PracticeTestsRepository,
    attemptId: string,
  ): Promise<RunnerQuestionDto[]> {
    const rows = await repository.attemptQuestions(attemptId);
    const options = await repository.options(rows.map((row) => row.question_id));
    return rows.map((row) => ({
      questionId: row.question_id,
      order: row.question_order,
      type: row.type as PracticeQuestionType,
      text: row.stem,
      options: options
        .filter((option) => option.question_id === row.question_id)
        .map((option) => ({ optionId: option.id, text: option.label })),
    }));
  }

  private shapeOf(attempt: AttemptRow) {
    return {
      totalQuestions: attempt.total_questions ?? 0,
      durationSeconds: attempt.duration_seconds ?? 0,
      timePerQuestionSeconds: attempt.time_per_question_seconds ?? 0,
    };
  }

  /**
   * `POST /attempts`. The limit check and the insert run under a per-student lock, so parallel
   * requests cannot exceed the limit. An unfinished attempt of the same category is returned
   * again (`resumed`) and uses no extra try, so a retried or double-clicked request is harmless.
   */
  async createAttempt(
    principal: Principal,
    body: CreateAttemptBody,
    improvement?: ImprovementPracticeStart,
  ): Promise<{ attempt: CreatedAttemptDto; created: boolean }> {
    const reader = new PracticeTestsRepository(this.deps.db);
    const student = await reader.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    if (student.account_status !== 'ACTIVE') {
      throw AppError.forbidden(
        'Your registration is not complete yet, so practice tests are not available.',
        'account-not-active',
      );
    }
    const tenant = { organizationId: student.organization_id, schoolId: student.school_id };

    const categoryId = body.categoryId ?? student.category_id;
    if (!categoryId) {
      throw AppError.validation([
        {
          field: 'categoryId',
          issue: 'You have no exam category yet, so no practice test is available.',
        },
      ]);
    }
    if (categoryId !== student.category_id) {
      throw AppError.forbidden('This category is not available to you.', 'practice-other-category');
    }
    const category = await reader.findCategory(tenant.organizationId, categoryId);
    if (!category?.is_active) throw AppError.notFound('category');

    const config = await reader.findConfig(tenant.organizationId, categoryId);
    const categoryShape = testShape(config);
    const shape = improvement
      ? {
          ...categoryShape,
          totalQuestions: improvement.questionCount,
          durationSeconds: improvement.durationSeconds,
        }
      : categoryShape;
    const defaultLimit = await this.defaultLimit(tenant);
    const limit = effectiveDailyLimit(defaultLimit, config);
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      await repository.lockStudent(student.user_id);

      // An open attempt is resumed, after closing it if its time has run out.
      const open = await repository.findOpenAttempt(student.user_id, categoryId);
      if (open) {
        const settled = await this.settle(trx, open, now);
        if (settled.status === 'CREATED' || settled.status === 'IN_PROGRESS') {
          if (improvement && settled.improvement_test_id !== improvement.improvementTestId) {
            throw new AppError('PRACTICE_TEST_NOT_AVAILABLE', {
              message:
                'You have another practice test in progress. Finish it first, then start this one.',
            });
          }
          const window = await repository.dayWindow(now, this.deps.timeZone);
          const used = await repository.countStarted(student.user_id, window.start, window.end);
          return {
            attempt: settled,
            resumed: true,
            used,
            questions: await this.runnerQuestions(repository, settled.id),
          };
        }
      }

      const window = await repository.dayWindow(now, this.deps.timeZone);
      const used = await repository.countStarted(student.user_id, window.start, window.end);
      if (limitState(used, limit).limitReached) {
        throw new AppError('DAILY_PRACTICE_LIMIT_REACHED', {
          details: [
            { field: 'dailyLimit', issue: String(limit) },
            { field: 'attemptsUsedToday', issue: String(used) },
            { field: 'resetAt', issue: isoInTimeZone(window.end, this.deps.timeZone) },
          ],
        });
      }

      const ids = await repository.draw(
        tenant.organizationId,
        categoryId,
        shape.totalQuestions,
        improvement?.filter,
      );
      if (improvement) {
        if (ids.length < improvement.minimumQuestions) {
          throw new AppError('PRACTICE_TEST_NOT_AVAILABLE');
        }
      } else if (ids.length < shape.totalQuestions) {
        throw new AppError('INSUFFICIENT_QUESTIONS', {
          details: [
            { field: 'categoryId', issue: 'Not enough approved questions for this category yet.' },
          ],
        });
      }
      const attemptId = randomUUID();
      await repository.insertAttempt({
        id: attemptId,
        organization_id: tenant.organizationId,
        school_id: student.school_id,
        student_id: student.user_id,
        category_id: categoryId,
        improvement_test_id: improvement?.improvementTestId ?? null,
        title: improvement?.title ?? `Practice test · ${category.name}`,
        status: 'CREATED',
        started_at: now,
        total_questions: ids.length,
        duration_seconds: shape.durationSeconds,
        time_per_question_seconds: shape.timePerQuestionSeconds,
        proctoring_enabled: shape.proctoringEnabled,
      });
      await repository.insertQuestions(
        ids.map((questionId, index) => ({
          attempt_id: attemptId,
          question_order: index + 1,
          question_id: questionId,
          action: null,
          selected_option_id: null,
          answer_text: null,
          is_correct: null,
          answered_at: null,
          time_taken_seconds: null,
        })),
      );
      const created = await repository.findAttempt(attemptId, {
        kind: 'student',
        userId: student.user_id,
      });
      if (!created) throw new Error('attempt not saved');
      return {
        attempt: created,
        resumed: false,
        used: used + 1,
        questions: await this.runnerQuestions(repository, attemptId),
      };
    });

    if (!outcome.resumed) {
      await this.deps.audit.record({
        action: 'practice.attempt.created',
        outcome: 'success',
        resource: { type: 'practice-attempt', id: outcome.attempt.id },
        metadata: {
          categoryId,
          dailyLimit: limit,
          attemptsUsedToday: outcome.used,
          ...(improvement ? { improvementTestId: improvement.improvementTestId } : {}),
        },
      });
    }
    const state = limitState(outcome.used, limit);
    return {
      created: !outcome.resumed,
      attempt: {
        attemptId: outcome.attempt.id,
        testType: 'PRACTICE',
        categoryId,
        status: outcome.attempt.status as CreatedAttemptDto['status'],
        ...this.shapeOf(outcome.attempt),
        proctoringEnabled: outcome.attempt.proctoring_enabled,
        dailyLimit: state.dailyLimit,
        attemptsUsedToday: state.attemptsUsedToday,
        remainingAttempts: state.remainingAttempts,
        resumed: outcome.resumed,
        createdAt: isoInTimeZone(outcome.attempt.started_at, this.deps.timeZone),
        accessToken: null,
        questions: outcome.questions,
      },
    };
  }

  /**
   * `POST /attempts` without a session. A visitor has no identity, so they get a secret that is
   * shown once and stored only as a hash; every later call must send it. The daily allowance is
   * counted per network address (`practice.visitor-daily-limit`) under an address-wide lock.
   * There is no resuming by category: the browser keeps the attempt id and secret itself.
   */
  async createVisitorAttempt(
    visitor: { readonly clientKey: string },
    body: CreateAttemptBody,
  ): Promise<{ attempt: CreatedAttemptDto; created: true }> {
    const organizationId = this.deps.publicOrganizationId;
    if (!organizationId) throw new AppError('SERVICE_UNAVAILABLE');
    const categoryId = body.categoryId;
    if (!categoryId) {
      throw AppError.validation([{ field: 'categoryId', issue: 'Choose a category to practise.' }]);
    }
    const reader = new PracticeTestsRepository(this.deps.db);
    const category = await reader.findCategory(organizationId, categoryId);
    if (!category?.is_active) throw AppError.notFound('category');

    const config = await reader.findConfig(organizationId, categoryId);
    const shape = testShape(config);
    const stored = await this.deps.settings.get(
      { organizationId, schoolId: null },
      PRACTICE_VISITOR_DAILY_LIMIT_SETTING.key,
      PRACTICE_VISITOR_DAILY_LIMIT_SETTING.schema,
    );
    // Visitors are unrestricted unless an administrator configured a limit (0 = none). The
    // students' limit and their category override never apply to visitors.
    const limit = stored?.limit ?? DEFAULT_PRACTICE_VISITOR_DAILY_LIMIT;
    const keyHash = sha256Hex(visitor.clientKey);
    const token = newVisitorToken();
    const owner: PracticeOwner = { kind: 'visitor', tokenHash: sha256Hex(token) };
    const now = this.now();

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      let used: number | null = null;
      if (limit > 0) {
        await repository.lockVisitor(keyHash);
        const window = await repository.dayWindow(now, this.deps.timeZone);
        used = await repository.countStartedByVisitor(
          organizationId,
          keyHash,
          window.start,
          window.end,
        );
        if (limitState(used, limit).limitReached) {
          throw new AppError('DAILY_PRACTICE_LIMIT_REACHED', {
            details: [
              { field: 'dailyLimit', issue: String(limit) },
              { field: 'attemptsUsedToday', issue: String(used) },
              { field: 'resetAt', issue: isoInTimeZone(window.end, this.deps.timeZone) },
            ],
          });
        }
      }
      const ids = await repository.draw(organizationId, categoryId, shape.totalQuestions);
      if (ids.length < shape.totalQuestions) {
        throw new AppError('INSUFFICIENT_QUESTIONS', {
          details: [
            { field: 'categoryId', issue: 'Not enough approved questions for this category yet.' },
          ],
        });
      }
      const attemptId = randomUUID();
      await repository.insertAttempt({
        id: attemptId,
        organization_id: organizationId,
        school_id: null,
        student_id: null,
        visitor_token_hash: owner.tokenHash,
        visitor_key_hash: keyHash,
        category_id: categoryId,
        title: `Practice test · ${category.name}`,
        status: 'CREATED',
        started_at: now,
        total_questions: shape.totalQuestions,
        duration_seconds: shape.durationSeconds,
        time_per_question_seconds: shape.timePerQuestionSeconds,
        proctoring_enabled: shape.proctoringEnabled,
      });
      await repository.insertQuestions(
        ids.map((questionId, index) => ({
          attempt_id: attemptId,
          question_order: index + 1,
          question_id: questionId,
          action: null,
          selected_option_id: null,
          answer_text: null,
          is_correct: null,
          answered_at: null,
          time_taken_seconds: null,
        })),
      );
      const created = await repository.findAttempt(attemptId, owner);
      if (!created) throw new Error('attempt not saved');
      return {
        attempt: created,
        used: used === null ? null : used + 1,
        questions: await this.runnerQuestions(repository, attemptId),
      };
    });

    await this.deps.audit.record({
      action: 'practice.attempt.created',
      outcome: 'success',
      resource: { type: 'practice-attempt', id: outcome.attempt.id },
      metadata: {
        categoryId,
        visitor: true,
        dailyLimit: limit > 0 ? limit : null,
        attemptsUsedToday: outcome.used,
      },
    });
    // No limit configured: the response carries no allowance at all.
    const state = outcome.used === null ? null : limitState(outcome.used, limit);
    return {
      created: true,
      attempt: {
        attemptId: outcome.attempt.id,
        testType: 'PRACTICE',
        categoryId,
        status: outcome.attempt.status as CreatedAttemptDto['status'],
        ...this.shapeOf(outcome.attempt),
        proctoringEnabled: outcome.attempt.proctoring_enabled,
        dailyLimit: state?.dailyLimit ?? null,
        attemptsUsedToday: state?.attemptsUsedToday ?? null,
        remainingAttempts: state?.remainingAttempts ?? null,
        resumed: false,
        createdAt: isoInTimeZone(outcome.attempt.started_at, this.deps.timeZone),
        accessToken: token,
        questions: outcome.questions,
      },
    };
  }

  private historyFilters(query: {
    fromDate?: string | undefined;
    toDate?: string | undefined;
    categoryId?: string | undefined;
  }) {
    return {
      from: query.fromDate,
      to: query.toDate,
      categoryId: query.categoryId,
      timeZone: this.deps.timeZone,
    };
  }

  /**
   * `GET /student/results`: the signed-in student's completed practice attempts, with totals over
   * everything that matches the filters. Only their own (the student id comes from the session,
   * never from the request).
   */
  async results(
    principal: Principal,
    query: StudentResultsQuery,
  ): Promise<{ items: ResultHistoryItemDto[]; total: number; summary: ResultSummaryDto }> {
    const repository = new PracticeTestsRepository(this.deps.db);
    const filters = this.historyFilters(query);
    const [{ rows, total }, totals] = await Promise.all([
      repository.listCompleted(
        principal.userId,
        filters,
        { by: query.sortBy, order: query.sortOrder },
        { limit: query.pageSize, offset: (query.page - 1) * query.pageSize },
      ),
      repository.summarize(principal.userId, filters),
    ]);
    return {
      total,
      summary: {
        totalAttempts: totals.total,
        averagePercentage: totals.average === null ? null : round2(totals.average),
        bestPercentage: totals.best,
        latestPercentage: totals.latest,
        averageTimeTakenSeconds:
          totals.averageTime === null ? null : Math.round(totals.averageTime),
      },
      items: rows.map((row) => {
        const count = row.total_questions ?? 0;
        const correct = row.correct_count ?? 0;
        const answered = row.answered_count ?? 0;
        return {
          attemptId: row.id,
          testType: 'PRACTICE' as const,
          categoryId: row.category_id,
          categoryName: row.category_name,
          status: 'COMPLETED' as const,
          submittedAt: isoInTimeZone(row.completed_at, this.deps.timeZone),
          totalQuestions: count,
          correctCount: correct,
          incorrectCount: Math.max(0, answered - correct),
          unansweredCount: Math.max(0, count - answered),
          score: row.score === null ? correct : Number(row.score),
          totalMarks: row.total_marks === null ? count : Number(row.total_marks),
          percentage: Number(row.score_percentage ?? 0),
          timeTakenSeconds: row.time_taken_seconds ?? 0,
          autoSubmitted: row.auto_submitted,
        };
      }),
    };
  }

  /**
   * `GET /student/results/analytics`: the score trend and per-topic strengths and weaknesses of
   * the student's completed practice attempts. A topic is rated only when enough of its questions
   * are included; practice tests have no sections.
   */
  async analytics(principal: Principal, query: StudentAnalyticsQuery): Promise<AnalyticsDto> {
    const repository = new PracticeTestsRepository(this.deps.db);
    const student = await repository.findStudent(principal.userId);
    if (!student) throw AppError.forbidden();
    const filters = this.historyFilters(query);
    const stored = await this.deps.settings.get(
      { organizationId: student.organization_id, schoolId: student.school_id },
      PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.key,
      PRACTICE_ANALYTICS_MIN_QUESTIONS_SETTING.schema,
    );
    const minQuestions = stored ?? DEFAULT_PRACTICE_ANALYTICS_MIN_QUESTIONS;
    const [trend, topicRows, materials] = await Promise.all([
      repository.trend(principal.userId, filters, TREND_LIMIT),
      repository.topicStats(principal.userId, filters),
      repository.relatedMaterials(
        student.organization_id,
        student.school_id,
        query.categoryId ?? student.category_id,
        RELATED_MATERIALS_LIMIT,
      ),
    ]);
    const topics = topicRows
      .map((row) => {
        const accuracy = accuracyPercentage(row.correct, row.total);
        return {
          topic: row.topic,
          totalQuestions: row.total,
          correctCount: row.correct,
          incorrectCount: row.incorrect,
          unansweredCount: row.unanswered,
          accuracyPercentage: accuracy,
          attempts: row.attempts,
          level: topicLevel(accuracy, row.total, minQuestions),
        };
      })
      .sort(compareTopics);
    return {
      trend: trend.map((row) => ({
        attemptId: row.id,
        submittedAt: isoInTimeZone(row.completed_at, this.deps.timeZone),
        percentage: Number(row.score_percentage ?? 0),
        score: row.score === null ? (row.correct_count ?? 0) : Number(row.score),
        totalMarks: row.total_marks === null ? (row.total_questions ?? 0) : Number(row.total_marks),
      })),
      trendLimit: TREND_LIMIT,
      sectionsAvailable: false,
      sections: [],
      topicsAvailable: topics.length > 0,
      topics,
      thresholds: {
        minQuestionsPerTopic: minQuestions,
        strongAccuracy: TOPIC_STRONG_ACCURACY,
        weakAccuracy: TOPIC_WEAK_ACCURACY,
      },
      studyMaterials: toStudyMaterials(materials),
    };
  }

  // --- the runner -------------------------------------------------------------------------------

  /** The owner's own attempt, locked; anyone else's (or an unknown id) is 404. */
  private async lockOwn(trx: Trx, owner: PracticeOwner, id: string): Promise<AttemptRow> {
    const repository = new PracticeTestsRepository(trx);
    const row = await repository.lockAttempt(id, owner);
    if (!row) throw AppError.notFound('attempt');
    return row;
  }

  /**
   * Closes an attempt whose time has run out (its unanswered questions count as incorrect) or
   * that was created and never begun for a day. Returns the attempt as it now stands.
   */
  private async settle(trx: Trx, attempt: AttemptRow, now: Date): Promise<AttemptRow> {
    const repository = new PracticeTestsRepository(trx);
    if (
      attempt.status === 'IN_PROGRESS' &&
      attempt.expires_at &&
      now.getTime() >= attempt.expires_at.getTime()
    ) {
      await this.finalize(trx, attempt, now, true);
    } else if (
      attempt.status === 'CREATED' &&
      now.getTime() - attempt.started_at.getTime() > UNSTARTED_ATTEMPT_TTL_MS
    ) {
      await repository.updateAttempt(attempt.id, { status: 'EXPIRED' });
    } else {
      return attempt;
    }
    const fresh = await repository.findAttempt(attempt.id, ownerOfRow(attempt));
    if (!fresh) throw AppError.notFound('attempt');
    return fresh;
  }

  /** Scores and completes an attempt (unanswered questions are incorrect). */
  private async finalize(trx: Trx, attempt: AttemptRow, now: Date, auto: boolean): Promise<void> {
    const repository = new PracticeTestsRepository(trx);
    const rows = await repository.attemptQuestions(attempt.id);
    const correct = rows.filter((row) => row.is_correct === true).length;
    const answered = rows.filter((row) => row.action === 'ANSWER').length;
    const total = attempt.total_questions ?? rows.length;
    const end = attempt.expires_at && now > attempt.expires_at ? attempt.expires_at : now;
    const taken = attempt.began_at
      ? Math.max(0, Math.round((end.getTime() - attempt.began_at.getTime()) / 1000))
      : 0;
    // Marks: each question's marks, earned when answered correctly (no negative marking).
    const marks = await repository.settleMarks(attempt.id);
    await repository.updateAttempt(attempt.id, {
      status: 'COMPLETED',
      completed_at: now,
      correct_count: correct,
      answered_count: answered,
      score: marks.score,
      total_marks: marks.totalMarks,
      score_percentage:
        marks.totalMarks > 0
          ? scorePercentage(marks.score, marks.totalMarks)
          : scorePercentage(correct, total),
      time_taken_seconds: taken,
      auto_submitted: auto,
      current_question_index: total,
    });
  }

  async get(owner: PracticeOwner, id: string): Promise<AttemptDto> {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) =>
      this.settle(trx, await this.lockOwn(trx, owner, id), now),
    );
    const repository = new PracticeTestsRepository(this.deps.db);
    const rows = await repository.attemptQuestions(id);
    const open = attempt.status === 'CREATED' || attempt.status === 'IN_PROGRESS';
    return {
      attemptId: attempt.id,
      testType: 'PRACTICE',
      categoryId: attempt.category_id,
      status: attempt.status as AttemptDto['status'],
      ...this.shapeOf(attempt),
      currentQuestionIndex: attempt.current_question_index,
      remainingSeconds:
        attempt.status === 'IN_PROGRESS'
          ? secondsLeft(attempt.expires_at, now)
          : attempt.status === 'CREATED'
            ? (attempt.duration_seconds ?? 0)
            : 0,
      questionRemainingSeconds:
        attempt.status === 'IN_PROGRESS'
          ? questionSecondsLeft(
              attempt.time_per_question_seconds ?? 0,
              attempt.question_started_at,
              now,
            )
          : null,
      beganAt: attempt.began_at ? isoInTimeZone(attempt.began_at, this.deps.timeZone) : null,
      answers: rows.flatMap((row) =>
        row.action
          ? [
              {
                questionId: row.question_id,
                action: row.action,
                selectedOptionId: row.selected_option_id,
                answerText: row.answer_text,
              },
            ]
          : [],
      ),
      questions: open ? await this.runnerQuestions(repository, id) : [],
    };
  }

  /** Starts the server-side timer once the student confirmed the instructions. Idempotent. */
  async begin(owner: PracticeOwner, id: string) {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      const row = await this.settle(trx, await this.lockOwn(trx, owner, id), now);
      if (row.status === 'COMPLETED' || row.status === 'EXPIRED') {
        throw conflict('This practice test is already finished.');
      }
      if (row.status === 'CREATED') {
        await repository.updateAttempt(id, {
          status: 'IN_PROGRESS',
          began_at: now,
          question_started_at: now,
          expires_at: new Date(now.getTime() + (row.duration_seconds ?? 0) * 1000),
        });
      }
      const fresh = await repository.findAttempt(id, owner);
      if (!fresh) throw AppError.notFound('attempt');
      return fresh;
    });
    return {
      attemptId: attempt.id,
      status: attempt.status as 'IN_PROGRESS',
      currentQuestionIndex: attempt.current_question_index,
      remainingSeconds: secondsLeft(attempt.expires_at, now),
      beganAt: attempt.began_at ? isoInTimeZone(attempt.began_at, this.deps.timeZone) : null,
    };
  }

  /**
   * Saves the answer (or skip) of the CURRENT question and moves on. The verdict is decided
   * here and kept server-side; answering the last question completes the attempt.
   */
  async answer(owner: PracticeOwner, id: string, body: AnswerBody) {
    const now = this.now();
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      const row = await this.lockOwn(trx, owner, id);
      const attempt = await this.settle(trx, row, now);
      if (attempt.status === 'COMPLETED') {
        throw conflict('The time for this practice test is over; it has been submitted.');
      }
      if (attempt.status !== 'IN_PROGRESS')
        throw conflict('Begin the practice test before answering.');

      const questions = await repository.attemptQuestions(id);
      const current = questions[attempt.current_question_index];
      if (!current) throw conflict('There is no question left to answer.');
      if (current.question_id !== body.questionId) {
        throw conflict('Only the current question can be answered; earlier questions are closed.');
      }
      if (current.action !== null) throw conflict('This question has already been answered.');

      let isCorrect: boolean | null = null;
      let optionId: string | null = null;
      let answerText: string | null = null;
      if (body.action === 'ANSWER') {
        if (current.type === 'NUMERIC') {
          if (!body.answerText || body.selectedOptionId) {
            throw AppError.validation([{ field: 'answerText', issue: 'Type your answer.' }]);
          }
          const typed = parseNumeric(body.answerText);
          if (typed === null) {
            throw AppError.validation([
              { field: 'answerText', issue: 'Enter a number such as 12, -7, 0.25 or 1/2.' },
            ]);
          }
          answerText = body.answerText;
          isCorrect =
            isNumericKey(current.answer_key) && isNumericCorrect(current.answer_key, typed);
        } else {
          if (!body.selectedOptionId || body.answerText) {
            throw AppError.validation([{ field: 'selectedOptionId', issue: 'Choose an option.' }]);
          }
          const options = await repository.options([current.question_id]);
          const chosen = options.find((option) => option.id === body.selectedOptionId);
          if (!chosen) {
            throw AppError.validation([
              { field: 'selectedOptionId', issue: 'This option does not belong to the question.' },
            ]);
          }
          optionId = chosen.id;
          isCorrect = chosen.is_correct;
        }
      } else if (body.selectedOptionId || body.answerText) {
        throw AppError.validation([
          { field: 'action', issue: 'A skipped question has no answer.' },
        ]);
      }

      const spent = attempt.question_started_at
        ? Math.max(0, Math.round((now.getTime() - attempt.question_started_at.getTime()) / 1000))
        : 0;
      await repository.recordAnswer(id, current.question_order, {
        action: body.action,
        selected_option_id: optionId,
        answer_text: answerText,
        is_correct: body.action === 'ANSWER' ? isCorrect : null,
        answered_at: now,
        time_taken_seconds: spent,
      });
      const next = attempt.current_question_index + 1;
      const total = attempt.total_questions ?? questions.length;
      if (next >= total) {
        await this.finalize(trx, { ...attempt, current_question_index: next }, now, false);
        return { nextQuestionIndex: next, remainingSeconds: 0, finished: true, completed: true };
      }
      await repository.updateAttempt(id, {
        current_question_index: next,
        question_started_at: now,
      });
      return {
        nextQuestionIndex: next,
        remainingSeconds: secondsLeft(attempt.expires_at, now),
        finished: false,
        completed: false,
      };
    });
    if (result.completed) await this.recordCompleted(id);
    return {
      nextQuestionIndex: result.nextQuestionIndex,
      remainingSeconds: result.remainingSeconds,
      finished: result.finished,
    };
  }

  /** Completes the attempt. Repeating it (or submitting a finished attempt) is harmless. */
  async submit(owner: PracticeOwner, id: string) {
    const now = this.now();
    const completedNow = await withTransaction(this.deps.db, async (trx) => {
      const attempt = await this.settle(trx, await this.lockOwn(trx, owner, id), now);
      if (attempt.status === 'COMPLETED') return false;
      if (attempt.status !== 'IN_PROGRESS')
        throw conflict('Begin the practice test before submitting it.');
      await this.finalize(trx, attempt, now, false);
      return true;
    });
    if (completedNow) await this.recordCompleted(id);
    return { attemptId: id, status: 'COMPLETED' as const, resultAvailable: true as const };
  }

  private async recordCompleted(id: string): Promise<void> {
    await this.deps.audit.record({
      action: 'practice.attempt.completed',
      outcome: 'success',
      resource: { type: 'practice-attempt', id },
    });
  }

  private async completed(owner: PracticeOwner, id: string): Promise<AttemptRow> {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) =>
      this.settle(trx, await this.lockOwn(trx, owner, id), now),
    );
    if (attempt.status !== 'COMPLETED')
      throw conflict('The result is available after the test is submitted.');
    return attempt;
  }

  /**
   * The finalized scorecard. Marks are read back from what finalizing stored; attempts finalized
   * before marks were stored read as one mark per question.
   */
  async result(owner: PracticeOwner, id: string): Promise<ResultDto> {
    const attempt = await this.completed(owner, id);
    const repository = new PracticeTestsRepository(this.deps.db);
    const rows = await repository.attemptQuestions(id);
    const total = attempt.total_questions ?? rows.length;
    const correct = attempt.correct_count ?? 0;
    const answered = attempt.answered_count ?? rows.filter((row) => row.action === 'ANSWER').length;
    const skipped = rows.filter((row) => row.action === 'SKIP').length;
    const completedAt = isoInTimeZone(attempt.completed_at ?? this.now(), this.deps.timeZone);
    const category = attempt.category_id
      ? await repository.findCategory(attempt.organization_id, attempt.category_id)
      : undefined;
    return {
      attemptId: attempt.id,
      testType: 'PRACTICE',
      categoryId: attempt.category_id,
      categoryName: category?.name ?? null,
      status: 'COMPLETED',
      totalQuestions: total,
      answeredCount: answered,
      skippedCount: skipped,
      unansweredCount: Math.max(0, total - answered),
      correctCount: correct,
      incorrectCount: Math.max(0, answered - correct),
      score: attempt.score === null ? correct : Number(attempt.score),
      totalMarks: attempt.total_marks === null ? total : Number(attempt.total_marks),
      scorePercentage: Number(attempt.score_percentage ?? 0),
      timeTakenSeconds: attempt.time_taken_seconds ?? 0,
      durationSeconds: attempt.duration_seconds ?? 0,
      submittedAt: completedAt,
      completedAt,
      autoSubmitted: attempt.auto_submitted,
      sectionPerformance: [],
    };
  }

  async review(owner: PracticeOwner, id: string): Promise<ReviewDto> {
    const attempt = await this.completed(owner, id);
    const repository = new PracticeTestsRepository(this.deps.db);
    const rows = await repository.attemptQuestions(id);
    const options = await repository.options(rows.map((row) => row.question_id));
    const category = attempt.category_id
      ? await repository.findCategory(attempt.organization_id, attempt.category_id)
      : undefined;
    const materials = await repository.relatedMaterials(
      attempt.organization_id,
      attempt.school_id,
      attempt.category_id,
      RELATED_MATERIALS_LIMIT,
    );
    const total = attempt.total_questions ?? rows.length;
    const correct = attempt.correct_count ?? 0;
    return {
      attemptId: id,
      status: 'COMPLETED',
      categoryName: category?.name ?? null,
      submittedAt: isoInTimeZone(attempt.completed_at ?? this.now(), this.deps.timeZone),
      totalQuestions: total,
      score: attempt.score === null ? correct : Number(attempt.score),
      totalMarks: attempt.total_marks === null ? total : Number(attempt.total_marks),
      scorePercentage: Number(attempt.score_percentage ?? 0),
      studyMaterials: toStudyMaterials(materials),
      items: rows.map((row) => {
        const own = options.filter((option) => option.question_id === row.question_id);
        const key = isNumericKey(row.answer_key)
          ? (row.answer_key as { value: number; text?: unknown })
          : null;
        const answered = row.action === 'ANSWER';
        const correctOption = own.find((option) => option.is_correct);
        // Attempts finalized before marks were stored: one mark per question.
        const maxMarks = row.max_marks === null ? 1 : Number(row.max_marks);
        const marksAwarded =
          row.marks_awarded === null ? (row.is_correct ? 1 : 0) : Number(row.marks_awarded);
        return {
          order: row.question_order,
          questionNumber: row.question_order,
          questionId: row.question_id,
          type: row.type as PracticeQuestionType,
          text: row.stem,
          options: own.map((option) => ({
            optionId: option.id,
            text: option.label,
            isCorrect: option.is_correct,
          })),
          selectedOptionId: row.selected_option_id,
          selectedAnswer: !answered
            ? null
            : row.type === 'NUMERIC'
              ? row.answer_text
              : (own.find((option) => option.id === row.selected_option_id)?.label ?? null),
          answerText: row.answer_text,
          correctOptionId: row.type === 'NUMERIC' ? null : (correctOption?.id ?? null),
          correctAnswer:
            row.type === 'NUMERIC'
              ? typeof key?.text === 'string'
                ? key.text
                : key
                  ? String(key.value)
                  : null
              : (correctOption?.label ?? null),
          outcome: !answered ? 'SKIPPED' : row.is_correct ? 'CORRECT' : 'INCORRECT',
          isAnswered: answered,
          isCorrect: answered ? row.is_correct === true : null,
          marksAwarded,
          maxMarks,
          explanation: row.explanation,
          studyMaterials: [],
        };
      }),
    };
  }
}

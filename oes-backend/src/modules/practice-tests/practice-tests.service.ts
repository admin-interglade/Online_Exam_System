import { randomUUID } from 'node:crypto';

import type { Kysely, Transaction } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import {
  DEFAULT_PRACTICE_DAILY_LIMIT,
  PRACTICE_DAILY_LIMIT_SETTING,
} from '../system-settings/index.js';

import { PracticeTestsRepository } from './practice-tests.repository.js';
import {
  effectiveDailyLimit,
  isNumericCorrect,
  isNumericKey,
  isoInTimeZone,
  limitState,
  parseNumeric,
  type PracticeQuestionType,
  scorePercentage,
  secondsLeft,
  testShape,
  UNSTARTED_ATTEMPT_TTL_MS,
} from './practice-tests.rules.js';
import type {
  AnswerBody,
  AttemptDto,
  CreateAttemptBody,
  CreatedAttemptDto,
  PracticeInfoDto,
  PracticeQuery,
  ResultDto,
  ReviewDto,
  RunnerQuestionDto,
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

type Trx = Transaction<Database>;
type AttemptRow = NonNullable<Awaited<ReturnType<PracticeTestsRepository['findAttempt']>>>;

const conflict = (message: string) => AppError.conflict(message);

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
      return {
        ...base,
        ...blankLimits,
        audience: 'VISITOR',
        categoryId: category?.id ?? null,
        categoryName: category?.name ?? null,
        ...testShape(config),
        canStart: false,
        startBlockedReason: principal ? 'STUDENT_ACCOUNT_REQUIRED' : 'SIGN_IN_REQUIRED',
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
    if (!category?.is_active) blocked = 'NO_CATEGORY';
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
  ): Promise<{ attempt: CreatedAttemptDto; created: boolean }> {
    const reader = new PracticeTestsRepository(this.deps.db);
    const student = await reader.findStudent(principal.userId);
    if (!student || student.account_status !== 'ACTIVE') throw AppError.forbidden();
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
    const shape = testShape(config);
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

      const ids = await repository.draw(tenant.organizationId, categoryId, shape.totalQuestions);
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
        organization_id: tenant.organizationId,
        school_id: student.school_id,
        student_id: student.user_id,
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
      const created = await repository.findAttempt(attemptId, student.user_id);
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
        metadata: { categoryId, dailyLimit: limit, attemptsUsedToday: outcome.used },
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
        questions: outcome.questions,
      },
    };
  }

  // --- the runner -------------------------------------------------------------------------------

  /** The caller's own attempt, locked; anyone else's (or an unknown id) is 404. */
  private async lockOwn(trx: Trx, principal: Principal, id: string): Promise<AttemptRow> {
    const repository = new PracticeTestsRepository(trx);
    const row = await repository.lockAttempt(id, principal.userId);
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
    const fresh = await repository.findAttempt(attempt.id, attempt.student_id);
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
    await repository.updateAttempt(attempt.id, {
      status: 'COMPLETED',
      completed_at: now,
      correct_count: correct,
      answered_count: answered,
      score_percentage: scorePercentage(correct, total),
      time_taken_seconds: taken,
      auto_submitted: auto,
      current_question_index: total,
    });
  }

  async get(principal: Principal, id: string): Promise<AttemptDto> {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) =>
      this.settle(trx, await this.lockOwn(trx, principal, id), now),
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
  async begin(principal: Principal, id: string) {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      const row = await this.settle(trx, await this.lockOwn(trx, principal, id), now);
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
      const fresh = await repository.findAttempt(id, principal.userId);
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
  async answer(principal: Principal, id: string, body: AnswerBody) {
    const now = this.now();
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new PracticeTestsRepository(trx);
      const row = await this.lockOwn(trx, principal, id);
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
  async submit(principal: Principal, id: string) {
    const now = this.now();
    const completedNow = await withTransaction(this.deps.db, async (trx) => {
      const attempt = await this.settle(trx, await this.lockOwn(trx, principal, id), now);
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

  private async completed(principal: Principal, id: string): Promise<AttemptRow> {
    const now = this.now();
    const attempt = await withTransaction(this.deps.db, async (trx) =>
      this.settle(trx, await this.lockOwn(trx, principal, id), now),
    );
    if (attempt.status !== 'COMPLETED')
      throw conflict('The result is available after the test is submitted.');
    return attempt;
  }

  async result(principal: Principal, id: string): Promise<ResultDto> {
    const attempt = await this.completed(principal, id);
    const rows = await new PracticeTestsRepository(this.deps.db).attemptQuestions(id);
    const total = attempt.total_questions ?? rows.length;
    const correct = attempt.correct_count ?? 0;
    const answered = rows.filter((row) => row.action === 'ANSWER').length;
    const skipped = rows.filter((row) => row.action === 'SKIP').length;
    return {
      attemptId: attempt.id,
      testType: 'PRACTICE',
      categoryId: attempt.category_id,
      totalQuestions: total,
      answeredCount: answered,
      skippedCount: skipped,
      unansweredCount: total - answered - skipped,
      correctCount: correct,
      incorrectCount: total - correct,
      scorePercentage: Number(attempt.score_percentage ?? 0),
      timeTakenSeconds: attempt.time_taken_seconds ?? 0,
      completedAt: isoInTimeZone(attempt.completed_at ?? this.now(), this.deps.timeZone),
      autoSubmitted: attempt.auto_submitted,
    };
  }

  /** Answers, correct answers and explanations: only once the attempt is COMPLETED. */
  async review(principal: Principal, id: string): Promise<ReviewDto> {
    await this.completed(principal, id);
    const repository = new PracticeTestsRepository(this.deps.db);
    const rows = await repository.attemptQuestions(id);
    const options = await repository.options(rows.map((row) => row.question_id));
    return {
      attemptId: id,
      items: rows.map((row) => {
        const own = options.filter((option) => option.question_id === row.question_id);
        const key = isNumericKey(row.answer_key)
          ? (row.answer_key as { value: number; text?: unknown })
          : null;
        return {
          order: row.question_order,
          questionId: row.question_id,
          type: row.type as PracticeQuestionType,
          text: row.stem,
          options: own.map((option) => ({
            optionId: option.id,
            text: option.label,
            isCorrect: option.is_correct,
          })),
          selectedOptionId: row.selected_option_id,
          answerText: row.answer_text,
          correctAnswer:
            row.type === 'NUMERIC'
              ? typeof key?.text === 'string'
                ? key.text
                : key
                  ? String(key.value)
                  : null
              : (own.find((option) => option.is_correct)?.label ?? null),
          outcome: row.action !== 'ANSWER' ? 'SKIPPED' : row.is_correct ? 'CORRECT' : 'INCORRECT',
          explanation: row.explanation,
        };
      }),
    };
  }
}

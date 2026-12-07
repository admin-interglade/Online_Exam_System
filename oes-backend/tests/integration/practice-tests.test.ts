import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Practice tests and the daily practice limit against PostgreSQL: configuration, attempt
 * creation, the sequential runner, scoring, review, ownership, the limit under concurrent
 * requests, and the category override set through the exam configuration. Set TEST_DATABASE_URL.
 */
const url = process.env.TEST_DATABASE_URL;

interface Question {
  questionId: string;
  order: number;
  type: string;
  text: string;
  options: { optionId: string; text: string }[];
}
interface Created {
  attemptId: string;
  status: string;
  resumed: boolean;
  dailyLimit: number;
  attemptsUsedToday: number;
  remainingAttempts: number;
  durationSeconds: number;
  questions: Question[];
}
interface Info {
  audience: string;
  canStart: boolean;
  startBlockedReason: string | null;
  dailyLimit: number | null;
  defaultDailyLimit: number | null;
  attemptsUsedToday: number | null;
  remainingAttempts: number | null;
  limitReached: boolean | null;
  resetAt: string | null;
  totalQuestions: number;
  proctoringEnabled: boolean;
  activeAttemptId: string | null;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('practice tests and the daily limit (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string }[];
  let categoryId: string;
  let examId: string;
  let sequence = 0;
  /** Question id → the right option id (choice) or the typed answer (numeric). */
  const keys = new Map<string, string>();

  async function createUser(role: Role, category: string | null = null): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: null,
        email: `pt.${run}.${n}@example.com`,
        mobile: `+915${run}${n}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    if (role === ROLES.STUDENT) {
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: org,
          school_id: null,
          school_name_other: null,
          full_name: `Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: category,
          category_status: category ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: category ? null : 'NO_MATCHING_CATEGORY',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: org, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const start = (who: string) =>
    call(who, 'POST', '/attempts', { testType: 'PRACTICE', categoryId: null, sectionId: null });

  /** Answers every question correctly, skipping the last, in order. */
  async function play(who: string, created: Created, skipLast = true) {
    data(await call(who, 'POST', `/attempts/${created.attemptId}/begin`));
    let result: { finished: boolean } = { finished: false };
    for (const question of created.questions) {
      const last = question.order === created.questions.length;
      const key = keys.get(question.questionId) ?? '';
      const body =
        last && skipLast
          ? { questionId: question.questionId, action: 'SKIP' }
          : question.type === 'NUMERIC'
            ? { questionId: question.questionId, action: 'ANSWER', answerText: key }
            : { questionId: question.questionId, action: 'ANSWER', selectedOptionId: key };
      result = data(await call(who, 'POST', `/attempts/${created.attemptId}/answers`, body));
    }
    return result;
  }

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      PUBLIC_SITE_ORGANIZATION_ID: org,
      PUBLIC_SITE_TIME_ZONE: 'Asia/Kolkata',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    categoryId = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: org,
          code: `PT${run}`,
          name: `Practice ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    // Three questions per test, 20 seconds each, a limit of 2 a day for this category.
    await database.db
      .insertInto('practice_test_config')
      .values({
        organization_id: org,
        category_id: categoryId,
        daily_limit: 2,
        total_questions: 3,
        time_per_question_seconds: 20,
      })
      .execute();

    const addQuestion = async (
      stem: string,
      kind: 'MC' | 'NUMERIC',
      review = 'APPROVED',
      active = true,
    ) => {
      const id = randomUUID();
      await database.db
        .insertInto('questions')
        .values({
          id,
          organization_id: org,
          category_id: categoryId,
          type: kind === 'MC' ? 'SINGLE_CHOICE' : 'NUMERIC',
          stem,
          explanation: `Because ${stem}`,
          default_marks: 1,
          answer_key:
            kind === 'NUMERIC' ? JSON.stringify({ value: 0.5, text: '1/2', tolerance: 0 }) : null,
          review_status: review as 'APPROVED',
          is_active: active,
        })
        .execute();
      if (kind === 'MC') {
        const right = randomUUID();
        await database.db
          .insertInto('question_options')
          .values([
            { id: right, question_id: id, position: 1, label: 'Right', is_correct: true },
            { question_id: id, position: 2, label: 'Wrong', is_correct: false },
          ])
          .execute();
        keys.set(id, right);
      } else {
        keys.set(id, '2/4');
      }
      return id;
    };
    await addQuestion(`Pool ${run} A`, 'MC');
    await addQuestion(`Pool ${run} B`, 'MC');
    await addQuestion(`Pool ${run} C`, 'NUMERIC');
    // Never served: waiting for review, and archived.
    await addQuestion(`Pool ${run} pending`, 'MC', 'PENDING_REVIEW');
    await addQuestion(`Pool ${run} archived`, 'MC', 'APPROVED', false);

    examId = (
      await database.db
        .insertInto('exams')
        .values({
          organization_id: org,
          category_id: categoryId,
          exam_level_id: (
            await database.db
              .insertInto('exam_levels')
              .values({ organization_id: org, code: `PL${run}`, name: 'Level', sequence: 1 })
              .returning('id')
              .executeTakeFirstOrThrow()
          ).id,
          code: `PX-${run}`,
          title: 'Practice limit exam',
          duration_minutes: 30,
          total_marks: 10,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;

    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    for (const name of ['ann', 'bob', 'cy', 'dee', 'eve']) {
      principals.set(name, await createUser(ROLES.STUDENT, categoryId));
    }
    principals.set('nocat', await createUser(ROLES.STUDENT));

    const built = await buildTestApp({
      env,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('shows visitors the configuration only, and students their own allowance', async () => {
    const visitor = data<Info>(await call(null, 'GET', `/practice?categoryId=${categoryId}`));
    expect(visitor).toMatchObject({
      audience: 'VISITOR',
      canStart: false,
      startBlockedReason: 'SIGN_IN_REQUIRED',
      totalQuestions: 3,
      proctoringEnabled: false,
      dailyLimit: null,
      remainingAttempts: null,
    });
    const student = data<Info>(await call('ann', 'GET', '/practice'));
    expect(student).toMatchObject({
      audience: 'STUDENT',
      canStart: true,
      dailyLimit: 2,
      defaultDailyLimit: 10,
      attemptsUsedToday: 0,
      remainingAttempts: 2,
      limitReached: false,
    });
    expect(student.resetAt).toMatch(/T00:00:00\+05:30$/);
    expect(data<Info>(await call('nocat', 'GET', '/practice')).startBlockedReason).toBe(
      'NO_CATEGORY',
    );
    expect((await call('ann', 'GET', `/practice?categoryId=${randomUUID()}`)).statusCode).toBe(403);
  });

  it('refuses visitors, staff and bad bodies', async () => {
    expect((await start('portal')).statusCode).toBe(403);
    expect((await call(null, 'POST', '/attempts', { testType: 'PRACTICE' })).statusCode).toBe(401);
    expect((await call('ann', 'POST', '/attempts', { testType: 'EXAM' })).statusCode).toBe(400);
    expect((await start('nocat')).statusCode).toBe(400);
    expect(
      (await call('ann', 'POST', '/attempts', { testType: 'PRACTICE', categoryId: randomUUID() }))
        .statusCode,
    ).toBe(403);
  });

  it('runs a whole practice test: questions without keys, sequential answers, score, review', async () => {
    const created = data<Created>(await start('ann'), 201);
    expect(created).toMatchObject({
      status: 'CREATED',
      resumed: false,
      attemptsUsedToday: 1,
      remainingAttempts: 1,
      durationSeconds: 60,
    });
    expect(created.questions).toHaveLength(3);
    // Only approved, active questions are drawn, and nothing reveals an answer.
    expect(
      created.questions.every((q) => !q.text.includes('pending') && !q.text.includes('archived')),
    ).toBe(true);
    const raw = JSON.stringify(created);
    expect(raw).not.toMatch(/isCorrect|answer_key|answerKey|explanation|correct/i);

    // Repeating the request returns the same attempt and uses no extra try.
    const again = data<Created>(await start('ann'), 200);
    expect(again).toMatchObject({
      attemptId: created.attemptId,
      resumed: true,
      attemptsUsedToday: 1,
    });

    // Not before "begin"; then strictly in order.
    const [first, second] = created.questions;
    const answer = (question: Question | undefined, body: object) =>
      call('ann', 'POST', `/attempts/${created.attemptId}/answers`, {
        questionId: question?.questionId,
        ...body,
      });
    expect((await answer(first, { action: 'SKIP' })).statusCode).toBe(409);
    const begun = data<{ status: string; remainingSeconds: number }>(
      await call('ann', 'POST', `/attempts/${created.attemptId}/begin`),
    );
    expect(begun.status).toBe('IN_PROGRESS');
    expect(begun.remainingSeconds).toBeGreaterThan(55);
    expect(
      data<{ status: string }>(await call('ann', 'POST', `/attempts/${created.attemptId}/begin`))
        .status,
    ).toBe('IN_PROGRESS');
    expect((await answer(second, { action: 'SKIP' })).statusCode).toBe(409);
    expect((await call('bob', 'GET', `/attempts/${created.attemptId}`)).statusCode).toBe(404);
    expect((await call('bob', 'POST', `/attempts/${created.attemptId}/submit`)).statusCode).toBe(
      404,
    );

    // Results and review are closed while the test runs.
    expect((await call('ann', 'GET', `/attempts/${created.attemptId}/result`)).statusCode).toBe(
      409,
    );
    expect((await call('ann', 'GET', `/attempts/${created.attemptId}/review`)).statusCode).toBe(
      409,
    );

    // Wrong shape is a 400 and keeps the question open.
    const typeMismatch =
      first?.type === 'NUMERIC'
        ? await answer(first, { action: 'ANSWER', selectedOptionId: randomUUID() })
        : await answer(first, { action: 'ANSWER', answerText: 'x' });
    expect(typeMismatch.statusCode).toBe(400);

    const resumed = data<{
      currentQuestionIndex: number;
      answers: unknown[];
      questions: Question[];
    }>(await call('ann', 'GET', `/attempts/${created.attemptId}`));
    expect(resumed).toMatchObject({ currentQuestionIndex: 0, answers: [] });
    expect(resumed.questions).toHaveLength(3);

    const finished = await play('ann', { ...created, status: 'IN_PROGRESS' }, true).catch(
      () => null,
    );
    // `play` begins again (idempotent) and answers all three, skipping the last.
    expect(finished).toMatchObject({ finished: true });
    expect((await answer(first, { action: 'SKIP' })).statusCode).toBe(409);

    const result = data<{
      totalQuestions: number;
      correctCount: number;
      skippedCount: number;
      scorePercentage: number;
      autoSubmitted: boolean;
    }>(await call('ann', 'GET', `/attempts/${created.attemptId}/result`));
    expect(result).toMatchObject({
      totalQuestions: 3,
      correctCount: 2,
      skippedCount: 1,
      scorePercentage: 66.67,
      autoSubmitted: false,
    });
    expect(
      data<{ status: string }>(await call('ann', 'POST', `/attempts/${created.attemptId}/submit`))
        .status,
    ).toBe('COMPLETED');

    const review = data<{
      items: { outcome: string; explanation: string | null; correctAnswer: string | null }[];
    }>(await call('ann', 'GET', `/attempts/${created.attemptId}/review`));
    expect(review.items.map((item) => item.outcome).sort()).toEqual([
      'CORRECT',
      'CORRECT',
      'SKIPPED',
    ]);
    expect(review.items.every((item) => item.explanation && item.correctAnswer)).toBe(true);
    expect(auditEvents.some((event) => event.action === 'practice.attempt.created')).toBe(true);
    expect(auditEvents.some((event) => event.action === 'practice.attempt.completed')).toBe(true);

    // Practice never reaches exam results or attempts.
    const rankings = await database.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('student_id', '=', principals.get('ann')?.userId ?? '')
      .execute();
    expect(rankings).toHaveLength(0);
  });

  it('enforces the daily limit, also for parallel requests', async () => {
    const first = data<Created>(await start('bob'), 201);
    await play('bob', first);
    // Four parallel starts: one new attempt at most (they are serialized per student).
    const burst = await Promise.all([1, 2, 3, 4].map(() => start('bob')));
    const bodies = burst.map((response) => response.json<{ data?: Created }>().data);
    expect(new Set(bodies.map((body) => body?.attemptId)).size).toBe(1);
    expect(burst.filter((response) => response.statusCode === 201)).toHaveLength(1);
    const second = bodies[0];
    expect(second?.attemptsUsedToday).toBe(2);
    if (second) await play('bob', second);

    const blocked = await start('bob');
    expect(blocked.statusCode).toBe(429);
    expect(errorOf(blocked).code).toBe('DAILY_PRACTICE_LIMIT_REACHED');
    const details: Record<string, string | undefined> = Object.fromEntries(
      (errorOf(blocked).details ?? []).map((item): [string, string] => [
        item.field ?? '',
        item.issue,
      ]),
    );
    expect(details).toMatchObject({ dailyLimit: '2', attemptsUsedToday: '2' });
    expect(details.resetAt).toMatch(/\+05:30$/);

    const info = data<Info>(await call('bob', 'GET', '/practice'));
    expect(info).toMatchObject({
      limitReached: true,
      remainingAttempts: 0,
      canStart: false,
      startBlockedReason: 'DAILY_LIMIT_REACHED',
    });
    // Another student is not affected, and the dashboard counts the same attempts.
    expect(data<Info>(await call('cy', 'GET', '/practice')).attemptsUsedToday).toBe(0);
    const dashboard = data<{ practice: { usedToday: number; dailyLimit: number } }>(
      await call('bob', 'GET', '/student/dashboard'),
    );
    expect(dashboard.practice).toMatchObject({ usedToday: 2, dailyLimit: 2 });
  });

  it('closes an attempt whose time is up, scoring unanswered questions as wrong', async () => {
    const created = data<Created>(await start('cy'), 201);
    data(await call('cy', 'POST', `/attempts/${created.attemptId}/begin`));
    await database.db
      .updateTable('practice_attempts')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', created.attemptId)
      .execute();
    const late = await call('cy', 'POST', `/attempts/${created.attemptId}/answers`, {
      questionId: created.questions[0]?.questionId,
      action: 'SKIP',
    });
    expect(late.statusCode).toBe(409);
    const attempt = data<{ status: string; remainingSeconds: number }>(
      await call('cy', 'GET', `/attempts/${created.attemptId}`),
    );
    expect(attempt).toMatchObject({ status: 'COMPLETED', remainingSeconds: 0 });
    const result = data<{ correctCount: number; unansweredCount: number; autoSubmitted: boolean }>(
      await call('cy', 'GET', `/attempts/${created.attemptId}/result`),
    );
    expect(result).toMatchObject({ correctCount: 0, unansweredCount: 3, autoSubmitted: true });
  });

  it('refuses to start when there are too few approved questions', async () => {
    await database.db
      .updateTable('practice_test_config')
      .set({ total_questions: 4 })
      .where('category_id', '=', categoryId)
      .execute();
    expect(data<Info>(await call('dee', 'GET', '/practice')).startBlockedReason).toBe(
      'NOT_ENOUGH_QUESTIONS',
    );
    const response = await start('dee');
    expect(response.statusCode).toBe(422);
    expect(errorOf(response).code).toBe('INSUFFICIENT_QUESTIONS');
    // Nothing was reserved.
    expect(data<Info>(await call('dee', 'GET', '/practice')).attemptsUsedToday).toBe(0);
    await database.db
      .updateTable('practice_test_config')
      .set({ total_questions: 3 })
      .where('category_id', '=', categoryId)
      .execute();
  });

  it('lets a Portal Admin change the category override without a deployment', async () => {
    expect(
      (await call('eve', 'PUT', `/admin/exams/${examId}`, { practiceDailyLimit: 1 })).statusCode,
    ).toBe(403);
    expect(
      (await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceDailyLimit: -1 }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceDailyLimit: 1.5 }))
        .statusCode,
    ).toBe(400);

    const set = data<{ practiceDailyLimit: number; practiceLimitEnabled: boolean }>(
      await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceDailyLimit: 1 }),
    );
    expect(set).toMatchObject({ practiceDailyLimit: 1, practiceLimitEnabled: true });
    expect(data<Info>(await call('eve', 'GET', '/practice')).dailyLimit).toBe(1);
    expect(data<Created>(await start('eve'), 201).remainingAttempts).toBe(0);

    // Switching the override off falls back to the default (10); the stored value is kept.
    const off = data<{ practiceDailyLimit: number; practiceLimitEnabled: boolean }>(
      await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceLimitEnabled: false }),
    );
    expect(off).toMatchObject({ practiceDailyLimit: 1, practiceLimitEnabled: false });
    expect(data<Info>(await call('eve', 'GET', '/practice')).dailyLimit).toBe(10);

    // Zero means no practice tests for the category.
    data(await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceDailyLimit: 0 }));
    expect(data<Info>(await call('eve', 'GET', '/practice')).limitReached).toBe(true);
    expect(auditEvents.some((event) => event.action === 'practice.limit.updated')).toBe(true);

    // The default itself is the system setting.
    await database.db
      .insertInto('system_settings' as never)
      .values({
        scope: 'ORGANIZATION',
        organization_id: org,
        key: 'practice.daily-limit',
        value: JSON.stringify({ limit: 7 }),
      })
      .execute();
    data(await call('portal', 'PUT', `/admin/exams/${examId}`, { practiceLimitEnabled: false }));
    expect(data<Info>(await call('eve', 'GET', '/practice')).defaultDailyLimit).toBe(7);
  });

  it('keeps unapproved questions out of exams (database guard)', async () => {
    const question = await database.db
      .selectFrom('questions')
      .select('id')
      .where('organization_id', '=', org)
      .where('review_status', '=', 'PENDING_REVIEW')
      .executeTakeFirstOrThrow();
    await expect(
      sql`insert into exam_questions (exam_id, question_id, position, marks) values (${examId}, ${question.id}, 1, 1)`.execute(
        database.db,
      ),
    ).rejects.toThrow(/not approved/);
  });
});

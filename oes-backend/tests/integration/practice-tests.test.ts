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
import { sha256Hex } from '../../src/modules/practice-tests/practice-tests.rules.js';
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
interface CreatedForVisitor extends Created {
  accessToken: string | null;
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
          school_name_other: 'Test School',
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
      headers: {
        origin: ALLOWED_ORIGIN,
        // `token:<secret>` is a visitor: no session, the attempt secret in its header.
        ...(who?.startsWith('token:')
          ? { 'x-practice-token': who.slice('token:'.length) }
          : who
            ? { 'x-test-user': who }
            : {}),
      },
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
  /** A visitor starts a practice test: no session, a category is required. */
  const startVisitor = () =>
    call(null, 'POST', '/attempts', { testType: 'PRACTICE', categoryId, sectionId: null });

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
    for (const name of ['ann', 'bob', 'cy', 'dee', 'eve', 'zed', 'amy', 'unpaid']) {
      principals.set(name, await createUser(ROLES.STUDENT, categoryId));
    }
    principals.set('nocat', await createUser(ROLES.STUDENT));

    const built = await buildTestApp({
      env,
      // The daily limits are system settings: read them from the database like production.
      dbSettings: true,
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
      // A visitor can start once a category is chosen; nothing about limits is revealed.
      canStart: true,
      startBlockedReason: null,
      totalQuestions: 3,
      proctoringEnabled: false,
      dailyLimit: null,
      remainingAttempts: null,
    });
    expect(data<Info>(await call(null, 'GET', '/practice'))).toMatchObject({
      audience: 'VISITOR',
      canStart: false,
      startBlockedReason: 'NO_CATEGORY',
    });
    expect((await call('portal', 'GET', `/practice?categoryId=${categoryId}`)).statusCode).toBe(
      200,
    );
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

  it('does not offer a practice test to a student whose account is not active yet', async () => {
    // E.g. the registration fee is unpaid: the account is PENDING_PAYMENT.
    await database.db
      .updateTable('users')
      .set({ status: 'PENDING_PAYMENT' })
      .where('id', '=', principals.get('unpaid')?.userId ?? '')
      .execute();
    expect(data<Info>(await call('unpaid', 'GET', '/practice'))).toMatchObject({
      canStart: false,
      startBlockedReason: 'ACCOUNT_NOT_ACTIVE',
    });
    // The server refuses it too, whatever the button says, and nothing is reserved.
    const refused = await start('unpaid');
    expect(refused.statusCode).toBe(403);
    const reserved = await database.db
      .selectFrom('practice_attempts')
      .select('id')
      .where('student_id', '=', principals.get('unpaid')?.userId ?? '')
      .execute();
    expect(reserved).toHaveLength(0);
  });

  it('refuses staff and bad bodies; a visitor must choose a category', async () => {
    expect((await start('portal')).statusCode).toBe(403);
    expect((await call(null, 'POST', '/attempts', { testType: 'PRACTICE' })).statusCode).toBe(400);
    expect(
      (await call(null, 'POST', '/attempts', { testType: 'PRACTICE', categoryId: randomUUID() }))
        .statusCode,
    ).toBe(404);
    expect((await call('ann', 'POST', '/attempts', { testType: 'EXAM' })).statusCode).toBe(400);
    expect((await start('nocat')).statusCode).toBe(400);
    expect(
      (await call('ann', 'POST', '/attempts', { testType: 'PRACTICE', categoryId: randomUUID() }))
        .statusCode,
    ).toBe(403);
  });

  it('lets a visitor take a practice test with the secret they were given', async () => {
    const created = data<CreatedForVisitor>(await startVisitor(), 201);
    expect(created.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ status: 'CREATED', resumed: false, durationSeconds: 60 });
    expect(created.questions).toHaveLength(3);
    // The secret is stored only as a hash, and no answer leaves the server during the test.
    expect(JSON.stringify({ ...created, accessToken: null })).not.toMatch(
      /isCorrect|answer_key|answerKey|explanation|correct/i,
    );
    const stored = await database.db
      .selectFrom('practice_attempts')
      .select(['student_id', 'visitor_token_hash', 'visitor_key_hash', 'proctoring_enabled'])
      .where('id', '=', created.attemptId)
      .executeTakeFirstOrThrow();
    expect(stored.student_id).toBeNull();
    expect(stored.visitor_token_hash).toBe(sha256Hex(created.accessToken ?? ''));
    expect(stored.visitor_token_hash).not.toBe(created.accessToken);
    expect(stored.visitor_key_hash).toHaveLength(64);
    expect(stored.proctoring_enabled).toBe(false);

    // Ownership: the secret, and only the secret, opens the attempt.
    const mine = `token:${created.accessToken ?? ''}`;
    const path = `/attempts/${created.attemptId}`;
    expect((await call(null, 'GET', path)).statusCode).toBe(401);
    expect((await call('token:not-a-secret', 'GET', path)).statusCode).toBe(401);
    expect((await call(`token:${'A'.repeat(43)}`, 'GET', path)).statusCode).toBe(404);
    expect((await call('bob', 'GET', path)).statusCode).toBe(404);
    expect((await call('portal', 'GET', path)).statusCode).toBe(403);
    expect(data<{ status: string }>(await call(mine, 'GET', path)).status).toBe('CREATED');
    // A visitor's secret never opens a student's attempt.
    const studentAttempt = data<Created>(await start('zed'), 201);
    expect((await call(mine, 'GET', `/attempts/${studentAttempt.attemptId}`)).statusCode).toBe(404);

    // The same rules as a student's test: begin, strictly in order, no result until submitted.
    const [, second] = created.questions;
    expect(
      (
        await call(mine, 'POST', `${path}/answers`, {
          questionId: second?.questionId,
          action: 'SKIP',
        })
      ).statusCode,
    ).toBe(409);
    expect((await call(mine, 'GET', `${path}/result`)).statusCode).toBe(409);
    expect((await call(mine, 'GET', `${path}/review`)).statusCode).toBe(409);
    expect(await play(mine, created)).toMatchObject({ finished: true });

    const result = data<{ totalQuestions: number; correctCount: number; scorePercentage: number }>(
      await call(mine, 'GET', `${path}/result`),
    );
    expect(result).toMatchObject({ totalQuestions: 3, correctCount: 2, scorePercentage: 66.67 });
    expect(data<{ status: string }>(await call(mine, 'POST', `${path}/submit`)).status).toBe(
      'COMPLETED',
    );
    const review = data<{ items: { outcome: string; correctAnswer: string | null }[] }>(
      await call(mine, 'GET', `${path}/review`),
    );
    expect(review.items.map((item) => item.outcome).sort()).toEqual([
      'CORRECT',
      'CORRECT',
      'SKIPPED',
    ]);
    expect(review.items.every((item) => item.correctAnswer)).toBe(true);

    // Practice never reaches exam rankings, for visitors or students.
    const examAttempts = await database.db
      .selectFrom('exam_attempts')
      .select('id')
      .where('organization_id', '=', org)
      .execute();
    expect(examAttempts).toHaveLength(0);
  });

  it('does not limit visitors unless a limit is configured, whatever the student override says', async () => {
    // The students of this category may start 2 a day; visitors are a different audience.
    const first = data<CreatedForVisitor>(await startVisitor(), 201);
    const second = data<CreatedForVisitor>(await startVisitor(), 201);
    expect(first.attemptId).not.toBe(second.attemptId);
    for (const created of [first, second]) {
      expect(created).toMatchObject({
        dailyLimit: null,
        attemptsUsedToday: null,
        remainingAttempts: null,
      });
    }
    const info = data<Info>(await call(null, 'GET', `/practice?categoryId=${categoryId}`));
    expect(info).toMatchObject({ audience: 'VISITOR', canStart: true, dailyLimit: null });
  });

  it('limits visitors per network address, also for parallel requests', async () => {
    const used = Number(
      (
        await database.db
          .selectFrom('practice_attempts')
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .where('organization_id', '=', org)
          .where('student_id', 'is', null)
          .executeTakeFirstOrThrow()
      ).total,
    );
    // The allowance is a system setting: allow exactly one more (saved through the Settings API,
    // which also refreshes the settings cache).
    data(
      await call('portal', 'PUT', '/admin/settings', {
        settings: [{ key: 'practice.visitor-daily-limit', value: used + 1 }],
        acknowledgeSensitive: true,
      }),
    );
    const burst = await Promise.all([1, 2, 3].map(() => startVisitor()));
    expect(burst.filter((response) => response.statusCode === 201)).toHaveLength(1);
    const blocked = burst.find((response) => response.statusCode === 429);
    expect(blocked).toBeDefined();
    if (blocked) {
      expect(errorOf(blocked).code).toBe('DAILY_PRACTICE_LIMIT_REACHED');
      const details = Object.fromEntries(
        (errorOf(blocked).details ?? []).map((item): [string, string] => [
          item.field ?? '',
          item.issue,
        ]),
      );
      expect(details).toMatchObject({ dailyLimit: String(used + 1) });
      expect(details.resetAt).toMatch(/\+05:30$/);
    }
    // A signed-in student has their own allowance and is not affected.
    expect(data<Info>(await call('zed', 'GET', '/practice')).attemptsUsedToday).toBe(1);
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

    // The default itself is the system setting (saved through the Settings API).
    data(
      await call('portal', 'PUT', '/admin/settings', {
        settings: [{ key: 'practice.daily-limit', value: 7 }],
        acknowledgeSensitive: true,
      }),
    );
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

  describe('scorecard, review and previous results', () => {
    interface Scorecard {
      status: string;
      categoryName: string | null;
      totalQuestions: number;
      answeredCount: number;
      skippedCount: number;
      unansweredCount: number;
      correctCount: number;
      incorrectCount: number;
      score: number;
      totalMarks: number;
      scorePercentage: number;
      timeTakenSeconds: number;
      durationSeconds: number;
      submittedAt: string;
      sectionPerformance: unknown[];
    }
    interface ReviewItem {
      order: number;
      questionNumber: number;
      type: string;
      outcome: string;
      isAnswered: boolean;
      isCorrect: boolean | null;
      marksAwarded: number;
      maxMarks: number;
      selectedAnswer: string | null;
      correctAnswer: string | null;
      correctOptionId: string | null;
      options: { optionId: string; text: string; isCorrect: boolean }[];
      selectedOptionId: string | null;
      studyMaterials: unknown[];
    }
    interface HistoryItem {
      attemptId: string;
      testType: string;
      status: string;
      categoryName: string | null;
      score: number;
      totalMarks: number;
      percentage: number;
      totalQuestions: number;
      correctCount: number;
      incorrectCount: number;
      unansweredCount: number;
      timeTakenSeconds: number;
      submittedAt: string;
    }
    const history = (who: string | null, query = '') =>
      call(who, 'GET', `/student/results${query}`);
    let amyAttempt = '';

    it('scores by marks and reads the finalized scorecard back', async () => {
      // Every question is worth 2 marks, so marks (not counts) decide the score.
      await database.db
        .updateTable('questions')
        .set({ default_marks: 2 })
        .where('organization_id', '=', org)
        .where('category_id', '=', categoryId)
        .execute();
      const created = data<Created>(await start('amy'), 201);
      amyAttempt = created.attemptId;
      // Two right, the last one skipped.
      await play('amy', created);

      // Nothing is final before the attempt is submitted... except it was just finished by play.
      const card = data<Scorecard>(
        await call('amy', 'GET', `/attempts/${created.attemptId}/result`),
      );
      expect(card).toMatchObject({
        status: 'COMPLETED',
        totalQuestions: 3,
        answeredCount: 2,
        skippedCount: 1,
        unansweredCount: 1,
        correctCount: 2,
        incorrectCount: 0,
        score: 4,
        totalMarks: 6,
        scorePercentage: 66.67,
        durationSeconds: 60,
        sectionPerformance: [],
      });
      expect(card.categoryName).toBe(`Practice ${run}`);
      expect(card.submittedAt).toMatch(/\+05:30$/);
      const stored = await database.db
        .selectFrom('practice_attempts')
        .select(['score', 'total_marks', 'score_percentage'])
        .where('id', '=', created.attemptId)
        .executeTakeFirstOrThrow();
      expect([Number(stored.score), Number(stored.total_marks)]).toEqual([4, 6]);
      // Re-reading returns the stored result: changing the question marks afterwards does not
      // move a finalized score.
      await database.db
        .updateTable('questions')
        .set({ default_marks: 5 })
        .where('organization_id', '=', org)
        .where('category_id', '=', categoryId)
        .execute();
      expect(
        data<Scorecard>(await call('amy', 'GET', `/attempts/${created.attemptId}/result`)),
      ).toMatchObject({ score: 4, totalMarks: 6 });
    });

    it('reviews every question with marks, answers, explanations and study materials', async () => {
      await database.db
        .insertInto('study_materials')
        .values([
          {
            organization_id: org,
            category_id: categoryId,
            title: `Fractions primer ${run}`,
            description: 'A short guide',
            material_type: 'LINK',
            external_url: 'https://materials.example.com/fractions',
            is_published: true,
            published_at: new Date(),
          },
          {
            organization_id: org,
            category_id: categoryId,
            title: `Draft material ${run}`,
            material_type: 'LINK',
            external_url: 'https://materials.example.com/draft',
            is_published: false,
          },
        ] as never)
        .execute();
      const review = data<{
        status: string;
        categoryName: string | null;
        score: number;
        totalMarks: number;
        totalQuestions: number;
        studyMaterials: { title: string; url: string; description: string | null }[];
        items: ReviewItem[];
      }>(await call('amy', 'GET', `/attempts/${amyAttempt}/review`));
      expect(review).toMatchObject({
        status: 'COMPLETED',
        score: 4,
        totalMarks: 6,
        totalQuestions: 3,
      });
      expect(review.items.map((item) => item.questionNumber)).toEqual([1, 2, 3]);
      expect(review.items.map((item) => item.order)).toEqual([1, 2, 3]);
      const [first, second, third] = review.items;
      expect(first && second && third).toBeTruthy();
      for (const item of review.items.slice(0, 2)) {
        expect(item).toMatchObject({
          outcome: 'CORRECT',
          isAnswered: true,
          isCorrect: true,
          marksAwarded: 2,
          maxMarks: 2,
        });
        expect(item.selectedAnswer).not.toBeNull();
        // A typed numeric answer may be written differently (2/4) from the stored one (1/2).
        if (item.type !== 'NUMERIC') expect(item.selectedAnswer).toBe(item.correctAnswer);
      }
      expect(third).toMatchObject({
        outcome: 'SKIPPED',
        isAnswered: false,
        isCorrect: null,
        marksAwarded: 0,
        maxMarks: 2,
        selectedAnswer: null,
      });
      expect(review.items.every((item) => item.studyMaterials.length === 0)).toBe(true);
      for (const item of review.items.filter((entry) => entry.type !== 'NUMERIC')) {
        expect(item.correctOptionId).toBe(
          item.options.find((option) => option.isCorrect)?.optionId,
        );
      }
      // Study materials: published, https, related to the category; nothing unpublished.
      const titles = review.studyMaterials.map((material) => material.title);
      expect(titles).toContain(`Fractions primer ${run}`);
      expect(titles).not.toContain(`Draft material ${run}`);
      expect(review.studyMaterials.every((material) => material.url.startsWith('https://'))).toBe(
        true,
      );
    });

    it('keeps the scorecard and review closed until submission, and to other people', async () => {
      const open = data<Created>(await start('amy'), 201);
      expect((await call('amy', 'GET', `/attempts/${open.attemptId}/result`)).statusCode).toBe(409);
      expect((await call('amy', 'GET', `/attempts/${open.attemptId}/review`)).statusCode).toBe(409);
      expect((await call('bob', 'GET', `/attempts/${amyAttempt}/result`)).statusCode).toBe(404);
      expect((await call('bob', 'GET', `/attempts/${amyAttempt}/review`)).statusCode).toBe(404);
      expect((await call('amy', 'GET', `/attempts/${randomUUID()}/result`)).statusCode).toBe(404);
      expect((await call(null, 'GET', `/attempts/${amyAttempt}/review`)).statusCode).toBe(401);
    });

    it('lists only the student’s own completed practice tests, with filters and pages', async () => {
      const mine = await history('amy');
      expect(mine.statusCode).toBe(200);
      expect(mine.headers['cache-control']).toMatch(/no-store/);
      const body = mine.json<{
        data: HistoryItem[];
        meta: {
          pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
        };
      }>();
      // The unfinished attempt of the previous test is not listed.
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({
        attemptId: amyAttempt,
        testType: 'PRACTICE',
        status: 'COMPLETED',
        categoryName: `Practice ${run}`,
        score: 4,
        totalMarks: 6,
        percentage: 66.67,
        totalQuestions: 3,
        correctCount: 2,
        incorrectCount: 0,
        unansweredCount: 1,
      });
      expect(body.data[0]?.submittedAt).toMatch(/\+05:30$/);
      expect(body.meta.pagination).toMatchObject({
        page: 1,
        pageSize: 10,
        totalItems: 1,
        totalPages: 1,
      });

      // Nobody else's attempts appear in it, and it never lists someone else's.
      const bob = (await history('bob')).json<{ data: HistoryItem[] }>().data;
      expect(bob.some((item) => item.attemptId === amyAttempt)).toBe(false);

      // Date filters use the completion day in the organization time zone.
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', {
        timeZone: 'Asia/Kolkata',
      });
      expect(
        (await history('amy', `?fromDate=${today}&toDate=${today}`)).json<{ data: unknown[] }>()
          .data,
      ).toHaveLength(1);
      expect(
        (await history('amy', `?toDate=${yesterday}`)).json<{ data: unknown[] }>().data,
      ).toHaveLength(0);
      expect(
        (await history('amy', `?fromDate=${today}`)).json<{ data: unknown[] }>().data,
      ).toHaveLength(1);

      // Pages.
      const paged = (await history('bob', '?pageSize=1&page=1')).json<{
        data: unknown[];
        meta: { pagination: { pageSize: number; totalItems: number } };
      }>();
      expect(paged.data).toHaveLength(1);
      expect(paged.meta.pagination.pageSize).toBe(1);
      expect(paged.meta.pagination.totalItems).toBeGreaterThan(1);
    });

    it('summarizes the whole history, sorts it and filters it by category', async () => {
      const everything = await history('bob', '?pageSize=50');
      const all = everything.json<{
        data: HistoryItem[];
        meta: {
          summary: {
            totalAttempts: number;
            averagePercentage: number | null;
            bestPercentage: number | null;
            latestPercentage: number | null;
            averageTimeTakenSeconds: number | null;
          };
        };
      }>();
      const percentages = all.data.map((item) => item.percentage);
      expect(all.meta.summary.totalAttempts).toBe(all.data.length);
      expect(all.meta.summary.bestPercentage).toBe(Math.max(...percentages));
      expect(all.meta.summary.averagePercentage).toBeCloseTo(
        percentages.reduce((sum, value) => sum + value, 0) / percentages.length,
        1,
      );
      // The latest is the most recently submitted, whatever the page or the sort.
      const newest = [...all.data].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0];
      expect(all.meta.summary.latestPercentage).toBe(newest?.percentage);
      expect(all.meta.summary.averageTimeTakenSeconds).not.toBeNull();

      // The summary covers all matching attempts even when only one is on the page.
      const paged = (await history('bob', '?pageSize=1&sortBy=score&sortOrder=asc')).json<{
        data: HistoryItem[];
        meta: { summary: { totalAttempts: number } };
      }>();
      expect(paged.data).toHaveLength(1);
      expect(paged.meta.summary.totalAttempts).toBe(all.data.length);

      // Sorting by percentage, either way, and by submission date.
      for (const order of ['asc', 'desc'] as const) {
        const sorted = (await history('bob', `?pageSize=50&sortBy=percentage&sortOrder=${order}`))
          .json<{ data: HistoryItem[] }>()
          .data.map((item) => item.percentage);
        expect(sorted).toEqual([...sorted].sort((a, b) => (order === 'asc' ? a - b : b - a)));
      }
      const byDate = (await history('bob', '?pageSize=50&sortBy=submittedAt&sortOrder=asc'))
        .json<{ data: HistoryItem[] }>()
        .data.map((item) => item.submittedAt);
      expect(byDate).toEqual([...byDate].sort());

      // Category filter: this category lists them, another one lists nothing and no numbers.
      const same = (await history('bob', `?categoryId=${categoryId}&pageSize=50`)).json<{
        data: unknown[];
      }>();
      expect(same.data).toHaveLength(all.data.length);
      const other = (await history('bob', `?categoryId=${randomUUID()}`)).json<{
        data: unknown[];
        meta: {
          summary: {
            totalAttempts: number;
            averagePercentage: number | null;
            latestPercentage: number | null;
          };
        };
      }>();
      expect(other.data).toEqual([]);
      expect(other.meta.summary).toMatchObject({
        totalAttempts: 0,
        averagePercentage: null,
        latestPercentage: null,
      });
    });

    it('returns the score trend in chronological order, and only the student’s own', async () => {
      const analytics = async (who: string | null, query = '') =>
        call(who, 'GET', `/student/results/analytics${query}`);
      const mine = await analytics('amy');
      expect(mine.statusCode).toBe(200);
      expect(mine.headers['cache-control']).toMatch(/no-store/);
      const body = mine.json<{
        data: {
          trend: {
            attemptId: string;
            submittedAt: string;
            percentage: number;
            score: number;
            totalMarks: number;
          }[];
          trendLimit: number;
          sectionsAvailable: boolean;
          sections: unknown[];
          topicsAvailable: boolean;
          topics: unknown[];
          thresholds: {
            minQuestionsPerTopic: number;
            strongAccuracy: number;
            weakAccuracy: number;
          };
          studyMaterials: { title: string; url: string }[];
        };
      }>().data;
      expect(body.trend).toHaveLength(1);
      expect(body.trend[0]).toMatchObject({
        attemptId: amyAttempt,
        percentage: 66.67,
        score: 4,
        totalMarks: 6,
      });
      expect(body).toMatchObject({
        trendLimit: 50,
        sectionsAvailable: false,
        sections: [],
        topicsAvailable: false,
        topics: [],
        thresholds: { minQuestionsPerTopic: 5, strongAccuracy: 80, weakAccuracy: 60 },
      });
      expect(body.studyMaterials.every((material) => material.url.startsWith('https://'))).toBe(
        true,
      );

      const bob = (await analytics('bob')).json<{
        data: { trend: { submittedAt: string; attemptId: string }[] };
      }>().data.trend;
      expect(bob.length).toBeGreaterThan(1);
      expect(bob.map((point) => point.submittedAt)).toEqual(
        [...bob.map((point) => point.submittedAt)].sort(),
      );
      expect(bob.some((point) => point.attemptId === amyAttempt)).toBe(false);
      // An empty filter has an empty trend; bad input and other audiences are refused.
      expect(
        (await analytics('amy', `?categoryId=${randomUUID()}`)).json<{
          data: { trend: unknown[] };
        }>().data.trend,
      ).toEqual([]);
      expect((await analytics('amy', '?fromDate=2026-12-31&toDate=2026-01-01')).statusCode).toBe(
        400,
      );
      expect((await analytics('amy', '?categoryId=nope')).statusCode).toBe(400);
      expect((await analytics(null)).statusCode).toBe(401);
      expect((await analytics('portal')).statusCode).toBe(403);
    });

    it('rates topics only with enough questions, and the threshold is a setting', async () => {
      const analytics = async () =>
        (await call('amy', 'GET', '/student/results/analytics')).json<{
          data: {
            topicsAvailable: boolean;
            thresholds: { minQuestionsPerTopic: number };
            topics: {
              topic: string;
              totalQuestions: number;
              correctCount: number;
              incorrectCount: number;
              unansweredCount: number;
              accuracyPercentage: number;
              attempts: number;
              level: string;
            }[];
          };
        }>().data;
      // The same topic written three ways is one topic.
      const pool = await database.db
        .selectFrom('questions')
        .select('id')
        .where('organization_id', '=', org)
        .where('category_id', '=', categoryId)
        .orderBy('id')
        .execute();
      const spellings = ['Fractions', 'fractions', '  FRACTIONS '];
      for (const [index, question] of pool.entries()) {
        await database.db
          .updateTable('questions')
          .set({ topic: spellings[index % spellings.length] ?? 'Fractions' })
          .where('id', '=', question.id)
          .execute();
      }
      const first = await analytics();
      expect(first.topicsAvailable).toBe(true);
      expect(first.topics).toHaveLength(1);
      // 3 questions are fewer than the default minimum of 5: not rated, however it went.
      expect(first.topics[0]).toMatchObject({
        totalQuestions: 3,
        correctCount: 2,
        incorrectCount: 0,
        unansweredCount: 1,
        accuracyPercentage: 66.67,
        attempts: 1,
        level: 'INSUFFICIENT_DATA',
      });
      expect(first.topics[0]?.topic.toLowerCase().trim()).toBe('fractions');

      data(
        await call('portal', 'PUT', '/admin/settings', {
          settings: [{ key: 'practice.analytics-min-questions', value: 3 }],
          acknowledgeSensitive: true,
        }),
      );
      const rated = await analytics();
      expect(rated.thresholds.minQuestionsPerTopic).toBe(3);
      expect(rated.topics[0]).toMatchObject({ level: 'AVERAGE', accuracyPercentage: 66.67 });
    });

    it('rejects bad history queries and other audiences', async () => {
      for (const query of [
        '?testType=EXAM',
        '?pageSize=51',
        '?page=0',
        '?fromDate=2026-13-45',
        '?fromDate=2026-12-31&toDate=2026-01-01',
        '?sortBy=name',
        '?sortOrder=sideways',
        '?categoryId=not-a-uuid',
      ]) {
        expect((await history('amy', query)).statusCode, query).toBe(400);
      }
      expect((await history(null)).statusCode).toBe(401);
      expect((await history('token:' + 'A'.repeat(43))).statusCode).toBe(401);
      expect((await history('portal')).statusCode).toBe(403);
    });
  });
});

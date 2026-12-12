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
  createRunnerQuestion,
  type SeededQuestion,
} from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Exam answer recovery (docs/exam-recovery-api.md) against PostgreSQL: versioned saves, bulk sync,
 * resume and sessions, the resume policy and the network events. Set TEST_DATABASE_URL to
 * enable. Students carry no tenant, like real sessions; users are injected with `x-test-user`.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/exam-attempts';

interface ErrorBody {
  error: { code: string; message: string };
}
interface Question {
  questionId: string;
  sectionId: string;
  questionNumber: number;
  questionText: string | null;
  questionType: string;
  options: { optionId: string; label: string; text: string }[];
  answer: { optionId?: string; text?: string } | null;
  status: string;
  markedForReview: boolean;
  accessible: boolean;
}
interface Loaded {
  attemptId: string;
  status: string;
  studentName: string;
  serverTime: string;
  remainingTimeSeconds: number;
  navigationMode: string;
  currentSectionId: string | null;
  fullscreenRequired: boolean;
  warningThresholdsSeconds: number[];
  totals: { questions: number; answered: number; markedForReview: number; notVisited: number };
  sections: {
    sectionId: string;
    name: string;
    questionCount: number;
    answeredCount: number;
    markedForReviewCount: number;
    accessible: boolean;
  }[];
  questions: Question[];
}
interface Fixture {
  who: string;
  examId: string;
  attemptId: string;
  studentId: string;
  questions: SeededQuestion[];
}

describe.skipIf(!url)('exam answer recovery (PostgreSQL)', () => {
  const orgA = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome?: string }[];
  let sequence = 0;
  let category: string;
  let level: string;

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: orgA,
        school_id: null,
        email: `er.${run}.${n}@example.com`,
        mobile: `+917${run}${n}`,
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
          organization_id: orgA,
          school_id: null,
          school_name_other: 'Test School',
          full_name: `Runner Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: category,
          category_status: 'ASSIGNED',
          category_review_reason: null,
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: orgA, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  async function templateVersion(options: {
    navigation: 'FREE' | 'LOCKED_SEQUENTIAL';
    negative?: number | null;
    sections: { name: string; count: number; marks: number; topics?: string[] }[];
  }): Promise<string> {
    const template = await database.db
      .insertInto('exam_templates')
      .values({ organization_id: orgA })
      .returning('id')
      .executeTakeFirstOrThrow();
    const version = await database.db
      .insertInto('exam_template_versions')
      .values({
        organization_id: orgA,
        template_id: template.id,
        version_number: 1,
        status: 'DRAFT',
        name: `Template ${run}`,
        category_id: category,
        exam_level_id: level,
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: options.navigation,
        negative_marking_enabled: options.negative != null,
        negative_marks: options.negative ?? null,
        overall_pass_percentage: null,
        progression_type: 'NONE',
        progression_value: null,
        validation: null,
        validated_at: null,
        published_at: null,
        published_by: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const [index, section] of options.sections.entries()) {
      await sql`
        insert into exam_template_sections
          (version_id, position, name, question_count, topics, marks_per_question)
        values (${version.id}, ${index + 1}, ${section.name}, ${section.count},
          ${JSON.stringify(section.topics ?? [])}::jsonb, ${section.marks})
      `.execute(database.db);
    }
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    return version.id;
  }

  async function createExam(templateVersionId: string | null, proctoring = false): Promise<string> {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `ER-${run}-${String(sequence)}`,
        title: `Runner exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 30 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        cancelled_at: null,
        proctoring_enabled: proctoring,
        template_version_id: templateVersionId,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /**
   * A running attempt of a fresh student with the given sections of questions already composed
   * (like `start` does). `marks`/`negative` apply to every question.
   */
  async function attempt(options: {
    sections: SeededQuestion[][];
    navigation?: 'FREE' | 'LOCKED_SEQUENTIAL';
    marks?: number;
    negative?: number;
    proctoring?: boolean;
    expiresInMinutes?: number;
  }): Promise<Fixture> {
    const principal = await createUser(ROLES.STUDENT);
    const who = `student-${String(principals.size)}`;
    principals.set(who, principal);
    const version = await templateVersion({
      navigation: options.navigation ?? 'FREE',
      sections: options.sections.map((questions, index) => ({
        name: `Section ${String(index + 1)}`,
        count: questions.length,
        marks: options.marks ?? 1,
      })),
    });
    const examId = await createExam(version, options.proctoring);
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${principal.userId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at)
      values (${orgA}, ${examId}, ${principal.userId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)},
        ${new Date(Date.now() + (options.expiresInMinutes ?? 40) * MINUTE)})
      returning id
    `.execute(database.db);
    const attemptId = inserted.rows[0]?.id ?? '';
    let position = 0;
    for (const [index, questions] of options.sections.entries()) {
      for (const question of questions) {
        position += 1;
        await sql`
          insert into exam_attempt_questions
            (attempt_id, question_id, position, section_position, section_name, marks,
             negative_marks)
          values (${attemptId}, ${question.id}, ${position}, ${index + 1},
            ${`Section ${String(index + 1)}`}, ${options.marks ?? 1}, ${options.negative ?? 0})
        `.execute(database.db);
      }
    }
    return {
      who,
      examId,
      attemptId,
      studentId: principal.userId,
      questions: options.sections.flat(),
    };
  }

  const choice = () =>
    createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category });

  // --- http -------------------------------------------------------------------------------------

  const call = (
    who: string | null,
    method: string,
    path: string,
    payload?: unknown,
    session?: string,
  ) =>
    app.inject({
      method,
      url: path,
      headers: {
        origin: ALLOWED_ORIGIN,
        ...(who ? { 'x-test-user': who } : {}),
        ...(session ? { 'x-exam-session-id': session } : {}),
      },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const load = async (f: Fixture) =>
    data<Loaded>(await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`));
  const submit = (f: Fixture, submissionType: 'MANUAL' | 'AUTO' = 'MANUAL', who = f.who) =>
    call(who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType });
  const at = (f: Fixture, index: number): SeededQuestion => {
    const question = f.questions[index];
    if (!question) throw new Error(`no question ${String(index)}`);
    return question;
  };
  const attemptRow = (f: Fixture) =>
    database.db
      .selectFrom('exam_attempts')
      .select([
        'status',
        'submitted_at',
        'expires_at',
        'submission_type',
        'current_section_position',
      ])
      .where('id', '=', f.attemptId)
      .executeTakeFirstOrThrow();
  const expire = (f: Fixture) =>
    sql`update exam_attempts set expires_at = now() - interval '1 minute',
        started_at = now() - interval '50 minutes' where id = ${f.attemptId}`.execute(
      database.db,
    );

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `ER-${run}`,
          name: `Juniors ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    level = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: 'Level 1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    const built = await buildTestApp({
      env,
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

  // --- helpers of this suite -----------------------------------------------------------------------

  const put = (f: Fixture, questionId: string, body: unknown, session?: string, who = f.who) =>
    call(who, 'PUT', `${BASE}/${f.attemptId}/answers/${questionId}`, body, session);
  const sync = (f: Fixture, answers: unknown[], session?: string, who = f.who) =>
    call(who, 'POST', `${BASE}/${f.attemptId}/answers/sync`, { answers }, session);
  const resume = (f: Fixture, sessionId: string, who = f.who) =>
    call(who, 'POST', `${BASE}/${f.attemptId}/resume`, { sessionId }, undefined);
  const event = (f: Fixture, eventType: string, session?: string, metadata?: unknown) =>
    call(
      f.who,
      'POST',
      `${BASE}/${f.attemptId}/proctor-events`,
      { eventType, occurredAt: new Date().toISOString(), ...(metadata ? { metadata } : {}) },
      session,
    );
  const setPolicy = (f: Fixture, policy: Record<string, unknown>) =>
    sql`update exam_attempts set resume_policy = ${JSON.stringify({
      enabled: true,
      maxResumes: 5,
      allowNewTabResume: true,
      allowBrowserRestart: true,
      timerContinuesWhileOffline: true,
      ...policy,
    })}::jsonb, max_resumes = ${Number(policy.maxResumes ?? 5)} where id = ${f.attemptId}`.execute(
      database.db,
    );
  const age = (f: Fixture, sessionId: string) =>
    sql`update exam_attempt_sessions set last_heartbeat_at = now() - interval '5 minutes'
        where attempt_id = ${f.attemptId} and session_id = ${sessionId}`.execute(database.db);
  const sessionRows = async (f: Fixture) =>
    (
      await sql<{ session_id: string; status: string }>`
        select session_id, status from exam_attempt_sessions where attempt_id = ${f.attemptId}
        order by started_at, session_id`.execute(database.db)
    ).rows;
  const eventRows = async (f: Fixture) =>
    (
      await sql<{
        event_type: string;
        severity: string;
        session_id: string | null;
        details: Record<string, unknown>;
      }>`select event_type, severity, session_id, details from proctoring_events
         where attempt_id = ${f.attemptId} order by created_at, occurred_at`.execute(database.db)
    ).rows;
  const answerRows = async (f: Fixture) =>
    (
      await sql<{
        question_id: string;
        answer_version: number;
        client_version: number | null;
        answered_at: Date | null;
      }>`select question_id, answer_version, client_version, answered_at from attempt_answers
         where attempt_id = ${f.attemptId}`.execute(database.db)
    ).rows;
  const countOf = async (f: Fixture) =>
    (
      await database.db
        .selectFrom('exam_attempts')
        .select(['resume_count', 'active_session_id'])
        .where('id', '=', f.attemptId)
        .executeTakeFirstOrThrow()
    ).resume_count;
  const SA = 'session-aaaaaaaa';
  const SB = 'session-bbbbbbbb';
  const SC = 'session-cccccccc';

  async function fresh(count = 3, options: Partial<Parameters<typeof attempt>[0]> = {}) {
    const questions = await Promise.all(Array.from({ length: count }, () => choice()));
    return attempt({ sections: [questions], ...options });
  }

  // --- versions ----------------------------------------------------------------------------------

  it('accepts higher client versions, repeats idempotently and rejects stale ones', async () => {
    const f = await fresh();
    const q = at(f, 0);
    const first = data<{
      attemptId: string;
      answer: { optionId: string } | null;
      serverVersion: number;
      clientVersion: number;
      status: string;
    }>(await put(f, q.id, { answer: { optionId: q.correctOptionId }, clientAnswerVersion: 1 }));
    expect(first).toMatchObject({
      attemptId: f.attemptId,
      answer: { optionId: q.correctOptionId },
      serverVersion: 1,
      clientVersion: 1,
      status: 'ANSWERED',
    });

    // The same queued answer again: stored state, no new version.
    const repeat = data<{ serverVersion: number; clientVersion: number }>(
      await put(f, q.id, { answer: { optionId: q.correctOptionId }, clientAnswerVersion: 1 }),
    );
    expect(repeat).toMatchObject({ serverVersion: 1, clientVersion: 1 });

    // The same version with another answer is a conflict, and nothing changes.
    const clash = await put(f, q.id, {
      answer: { optionId: q.wrongOptionId },
      clientAnswerVersion: 1,
    });
    expect(clash.statusCode).toBe(409);
    expect(errorOf(clash).code).toBe('STALE_ANSWER_VERSION');

    const newer = data<{ serverVersion: number }>(
      await put(f, q.id, { answer: { optionId: q.wrongOptionId }, clientAnswerVersion: 3 }),
    );
    expect(newer.serverVersion).toBe(2);

    const stale = await put(f, q.id, {
      answer: { optionId: q.correctOptionId },
      clientAnswerVersion: 2,
    });
    expect(stale.statusCode).toBe(409);
    const body = stale.json<{
      error: { code: string; details: { field: string; issue: string }[] };
    }>().error;
    expect(body.code).toBe('STALE_ANSWER_VERSION');
    const detail = (field: string) => body.details.find((d) => d.field === field)?.issue;
    expect(detail('serverVersion')).toBe('2');
    expect(detail('clientVersion')).toBe('3');
    expect(JSON.parse(detail('answer') ?? 'null')).toEqual({ optionId: q.wrongOptionId });

    // The server's answer was not overwritten and the reload reports both versions.
    const loaded = await load(f);
    const loadedQuestion = loaded.questions[0] as Question & {
      serverVersion: number;
      clientVersion: number;
    };
    expect(loadedQuestion.answer).toEqual({ optionId: q.wrongOptionId });
    expect(loadedQuestion.serverVersion).toBe(2);
    expect(loadedQuestion.clientVersion).toBe(3);
    expect(loaded.questions[1]).toMatchObject({ serverVersion: 0, clientVersion: 0 });

    // Without a version the last write wins (older clients); clearing is versioned too.
    const legacy = data<{ serverVersion: number }>(
      await put(f, q.id, { answer: { optionId: q.correctOptionId } }),
    );
    expect(legacy.serverVersion).toBe(3);
    const cleared = data<{ answer: unknown; serverVersion: number; status: string }>(
      await put(f, q.id, { answer: null, clientAnswerVersion: 4 }),
    );
    expect(cleared).toMatchObject({ answer: null, serverVersion: 4, status: 'NOT_ANSWERED' });
    expect(await answerRows(f)).toHaveLength(1);
  });

  // --- bulk sync ---------------------------------------------------------------------------------

  it('syncs queued answers independently and idempotently', async () => {
    const f = await fresh(4);
    const [q0, q1, q2] = [at(f, 0), at(f, 1), at(f, 2)];
    // q1 already has a newer version on the server.
    expect((await put(f, q1.id, { answer: { optionId: q1.correctOptionId }, clientAnswerVersion: 5 })).statusCode).toBe(200);

    const items = [
      { questionId: q0.id, answer: { optionId: q0.correctOptionId }, clientVersion: 1 },
      { questionId: q1.id, answer: { optionId: q1.wrongOptionId }, clientVersion: 2 },
      { questionId: q2.id, answer: { optionId: q0.correctOptionId }, clientVersion: 1 },
      { questionId: randomUUID(), answer: { optionId: q0.correctOptionId }, clientVersion: 1 },
    ];
    const first = data<{
      synced: { questionId: string; serverVersion: number; clientVersion: number; status: string; answerStatus: string }[];
      failed: { questionId: string; code: string; serverVersion?: number; clientVersion?: number; answer?: unknown }[];
      remainingTimeSeconds: number;
    }>(await sync(f, items));
    expect(first.synced).toEqual([
      expect.objectContaining({
        questionId: q0.id,
        serverVersion: 1,
        clientVersion: 1,
        status: 'SYNCED',
        answerStatus: 'ANSWERED',
      }),
    ]);
    const codes = Object.fromEntries(first.failed.map((item) => [item.questionId, item]));
    expect(codes[q1.id]).toMatchObject({
      code: 'STALE_ANSWER_VERSION',
      serverVersion: 1,
      clientVersion: 5,
      answer: { optionId: q1.correctOptionId },
    });
    expect(codes[q2.id]?.code).toBe('INVALID_ANSWER');
    expect(first.failed.find((item) => item.code === 'QUESTION_NOT_FOUND')).toBeDefined();
    expect(first.remainingTimeSeconds).toBeGreaterThan(0);

    // The same request again: repeats are DUPLICATE, the stale item still fails, no new rows.
    const again = data<{ synced: { questionId: string; status: string; serverVersion: number }[] }>(
      await sync(f, items),
    );
    expect(again.synced).toEqual([
      expect.objectContaining({ questionId: q0.id, status: 'DUPLICATE', serverVersion: 1 }),
    ]);
    const rows = await answerRows(f);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.question_id === q0.id)?.answer_version).toBe(1);

    // Several versions of one question: applied oldest first, the highest wins.
    const multi = data<{ synced: { clientVersion: number; status: string }[] }>(
      await sync(f, [
        { questionId: at(f, 3).id, answer: { optionId: at(f, 3).wrongOptionId }, clientVersion: 2 },
        { questionId: at(f, 3).id, answer: { optionId: at(f, 3).correctOptionId }, clientVersion: 1 },
      ]),
    );
    expect(multi.synced.map((item) => item.clientVersion)).toEqual([1, 2]);
    const loaded = await load(f);
    expect(loaded.questions[3]?.answer).toEqual({ optionId: at(f, 3).wrongOptionId });
  });

  it('rejects a sync for another student, an expired or a submitted attempt', async () => {
    const f = await fresh(2);
    const q = at(f, 0);
    const body = [{ questionId: q.id, answer: { optionId: q.correctOptionId }, clientVersion: 1 }];
    const other = await attempt({ sections: [[await choice()]] });
    expect((await sync(f, body, undefined, other.who)).statusCode).toBe(404);
    expect(errorOf(await sync(f, body, undefined, 'portal')).code).not.toBe('SECTION_ACCESS_DENIED');

    await expire(f);
    const late = await sync(f, body);
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).code).toBe('EXAM_TIME_EXPIRED');
    expect((await attemptRow(f)).status).toBe('AUTO_SUBMITTED');
    expect(await answerRows(f)).toHaveLength(0);

    const g = await fresh(2);
    expect((await submit(g)).statusCode).toBe(200);
    const after = await sync(g, [
      { questionId: at(g, 0).id, answer: { optionId: at(g, 0).correctOptionId }, clientVersion: 1 },
    ]);
    expect(after.statusCode).toBe(409);
    expect(errorOf(after).code).toBe('EXAM_ALREADY_SUBMITTED');
    expect(await answerRows(g)).toHaveLength(0);

    const bad = await sync(g, []);
    expect(bad.statusCode).toBe(400);
  });

  it('reports a closed section per item when syncing a sequential exam', async () => {
    const one = await Promise.all([choice(), choice()]);
    const two = await Promise.all([choice(), choice()]);
    const f = await attempt({ sections: [one, two], navigation: 'LOCKED_SEQUENTIAL' });
    const result = data<{
      synced: { questionId: string }[];
      failed: { questionId: string; code: string }[];
    }>(
      await sync(f, [
        { questionId: one[0].id, answer: { optionId: one[0].correctOptionId }, clientVersion: 1 },
        { questionId: two[0].id, answer: { optionId: two[0].correctOptionId }, clientVersion: 1 },
      ]),
    );
    expect(result.synced.map((item) => item.questionId)).toEqual([one[0].id]);
    expect(result.failed).toEqual([
      expect.objectContaining({ questionId: two[0].id, code: 'SECTION_ACCESS_DENIED' }),
    ]);
  });

  // --- resume ------------------------------------------------------------------------------------

  interface Resumed {
    attemptId: string;
    sessionId: string;
    sessionStatus: string;
    resumeCount: number;
    maxResumes: number;
    resumesRemaining: number;
    remainingTimeSeconds: number;
    lastSavedAt: string | null;
    resumeAllowed: boolean;
    policy: { allowNewTabResume: boolean; allowBrowserRestart: boolean; timerContinuesWhileOffline: boolean };
  }

  it('starts a session, continues it, then counts a takeover as a resume with its events', async () => {
    const f = await fresh();
    const started = data<Resumed>(await resume(f, SA));
    expect(started).toMatchObject({
      attemptId: f.attemptId,
      sessionId: SA,
      sessionStatus: 'STARTED',
      resumeCount: 0,
      maxResumes: 5,
      resumesRemaining: 5,
      resumeAllowed: true,
      lastSavedAt: null,
      policy: { allowNewTabResume: true, allowBrowserRestart: true, timerContinuesWhileOffline: true },
    });
    expect(started.remainingTimeSeconds).toBeGreaterThan(30 * 60);

    // A refresh keeps the session id: nothing is counted.
    expect(data<Resumed>(await resume(f, SA)).sessionStatus).toBe('CONTINUED');
    expect(await countOf(f)).toBe(0);

    expect((await put(f, at(f, 0).id, answerBody(f), SA)).statusCode).toBe(200);

    // A second tab takes over while the first is fresh: a resume.
    const resumed = data<Resumed>(await resume(f, SB));
    expect(resumed).toMatchObject({ sessionStatus: 'RESUMED', resumeCount: 1, resumesRemaining: 4 });
    expect(resumed.lastSavedAt).not.toBeNull();
    expect(await sessionRows(f)).toEqual([
      { session_id: SA, status: 'REPLACED' },
      { session_id: SB, status: 'ACTIVE' },
    ]);
    const events = await eventRows(f);
    expect(events.map((e) => e.event_type)).toEqual([
      'SESSION_STARTED',
      'SESSION_ENDED',
      'SESSION_STARTED',
      'EXAM_RESUMED',
    ]);
    expect(events[3]).toMatchObject({ session_id: SB, severity: 'INFO' });
    expect(events[3]?.details).toMatchObject({
      resumeNumber: 1,
      sessionId: SB,
      reason: 'NEW_TAB',
    });
    expect(typeof events[3]?.details.remainingTimeSeconds).toBe('number');
    expect(auditEvents.some((e) => e.action === 'exam-attempts.resumed')).toBe(true);

    // The status page reports the counters.
    const status = data<{ resumeCount: number; maxResumes: number }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`, undefined, SB),
    );
    expect(status).toMatchObject({ resumeCount: 1, maxResumes: 5 });
  });

  function answerBody(f: Fixture) {
    return { answer: { optionId: at(f, 0).correctOptionId }, clientAnswerVersion: 1 };
  }

  it('enforces the resume limit and never changes the count when refusing', async () => {
    const f = await fresh();
    await setPolicy(f, { maxResumes: 1 });
    expect(data<Resumed>(await resume(f, SA)).sessionStatus).toBe('STARTED');
    expect(data<Resumed>(await resume(f, SB)).resumeCount).toBe(1);
    const refused = await resume(f, SC);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('MAX_RESUMES_EXCEEDED');
    expect(await countOf(f)).toBe(1);
    // The active session did not change and still works; the refused one is not let in.
    expect(await sessionRows(f)).toHaveLength(2);
    expect((await put(f, at(f, 0).id, answerBody(f), SB)).statusCode).toBe(200);
    expect(errorOf(await put(f, at(f, 0).id, answerBody(f), SC)).code).toBe('SESSION_REPLACED');
    expect(auditEvents.some((e) => e.action === 'exam-attempts.resume.refused')).toBe(true);
    // The deadline did not move.
    expect((await attemptRow(f)).status).toBe('IN_PROGRESS');
  });

  it('applies the new-tab, browser-restart and enabled switches of the policy', async () => {
    const noTab = await fresh();
    await setPolicy(noTab, { allowNewTabResume: false });
    await resume(noTab, SA);
    const denied = await resume(noTab, SB);
    expect(denied.statusCode).toBe(409);
    expect(errorOf(denied).code).toBe('SESSION_ACTIVE_ELSEWHERE');
    expect(await countOf(noTab)).toBe(0);
    // Once the first window is gone (stale) it is a browser restart, which is allowed.
    await age(noTab, SA);
    const restart = data<Resumed>(await resume(noTab, SB));
    expect(restart).toMatchObject({ sessionStatus: 'RESUMED', resumeCount: 1 });
    expect((await eventRows(noTab)).at(-1)?.details).toMatchObject({ reason: 'BROWSER_RESTART' });

    const noRestart = await fresh();
    await setPolicy(noRestart, { allowBrowserRestart: false });
    await resume(noRestart, SA);
    await age(noRestart, SA);
    const blocked = await resume(noRestart, SB);
    expect(blocked.statusCode).toBe(403);
    expect(errorOf(blocked).code).toBe('RESUME_NOT_ALLOWED');
    expect(await countOf(noRestart)).toBe(0);
    // A new tab (first window still fresh) is fine for this policy.
    await resume(noRestart, SC); // SA is stale: refused too
    expect(await countOf(noRestart)).toBe(0);

    const off = await fresh();
    await setPolicy(off, { enabled: false, maxResumes: 0 });
    expect(data<Resumed>(await resume(off, SA)).sessionStatus).toBe('STARTED');
    const none = await resume(off, SB);
    expect(none.statusCode).toBe(403);
    expect(errorOf(none).code).toBe('RESUME_NOT_ALLOWED');
  });

  it('keeps the count across refreshes and lets a replaced window take its place back', async () => {
    const f = await fresh();
    await resume(f, SA);
    await resume(f, SB);
    expect(await countOf(f)).toBe(1);
    // Reloading either page again does not add resumes while its session is the active one.
    await resume(f, SB);
    await resume(f, SB);
    expect(await countOf(f)).toBe(1);
    // The replaced window uses "Use this window": a real resume, its row is reactivated.
    const back = data<Resumed>(await resume(f, SA));
    expect(back).toMatchObject({ sessionStatus: 'RESUMED', resumeCount: 2 });
    expect(await sessionRows(f)).toEqual([
      { session_id: SA, status: 'ACTIVE' },
      { session_id: SB, status: 'REPLACED' },
    ]);
  });

  it('refuses to resume finished attempts, other students’ attempts and bad session ids', async () => {
    const f = await fresh();
    const other = await fresh();
    expect((await resume(f, SA, other.who)).statusCode).toBe(404);
    expect((await call(f.who, 'POST', `${BASE}/${f.attemptId}/resume`, { sessionId: 'short' })).statusCode).toBe(400);
    expect(
      (await call(f.who, 'POST', `${BASE}/${f.attemptId}/resume`, { sessionId: SA, extra: 1 })).statusCode,
    ).toBe(400);
    const badHeader = await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`, undefined, 'bad id!');
    expect(badHeader.statusCode).toBe(400);

    await resume(f, SA);
    expect(
      (await call(f.who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType: 'MANUAL' }, SA)).statusCode,
    ).toBe(200);
    const finished = await resume(f, SB);
    expect(finished.statusCode).toBe(409);
    expect(errorOf(finished).code).toBe('ATTEMPT_NOT_ACTIVE');
    expect(await sessionRows(f)).toEqual([{ session_id: SA, status: 'ENDED' }]);

    const g = await fresh();
    await expire(g);
    const expired = await resume(g, SA);
    expect(expired.statusCode).toBe(409);
    expect(errorOf(expired).code).toBe('EXAM_TIME_EXPIRED');
    expect((await attemptRow(g)).status).toBe('AUTO_SUBMITTED');
  });

  it('handles concurrent resumes with the right count', async () => {
    const f = await fresh();
    // Two tabs open the same fresh attempt at once with the same session: one start, one no-op.
    const both = await Promise.all([resume(f, SA), resume(f, SA)]);
    expect(both.map((r) => data<Resumed>(r).sessionStatus).sort()).toEqual(['CONTINUED', 'STARTED']);
    expect(await sessionRows(f)).toHaveLength(1);

    // Three different tabs at once with room for two resumes: exactly two succeed.
    await setPolicy(f, { maxResumes: 2 });
    const racers = await Promise.all([resume(f, SA + 'x'), resume(f, SB), resume(f, SC)]);
    const codes = racers.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 200, 403]);
    expect(await countOf(f)).toBe(2);
    const active = (await sessionRows(f)).filter((row) => row.status === 'ACTIVE');
    expect(active).toHaveLength(1);
    expect(
      racers.filter((r) => r.statusCode === 403).map((r) => errorOf(r).code),
    ).toEqual(['MAX_RESUMES_EXCEEDED']);
  });

  // --- sessions ----------------------------------------------------------------------------------

  it('rejects every runner call from a replaced window and from one without a session', async () => {
    const f = await fresh();
    const q = at(f, 0);
    // No session yet: calls without the header still work (attempts started before this feature).
    expect((await put(f, q.id, { answer: { optionId: q.correctOptionId }, clientAnswerVersion: 1 })).statusCode).toBe(200);

    await resume(f, SA);
    await resume(f, SB);
    const replaced = async (response: InjectResponse) => {
      expect(response.statusCode, response.body).toBe(409);
      expect(errorOf(response).code).toBe('SESSION_REPLACED');
    };
    await replaced(await put(f, q.id, { answer: null }, SA));
    await replaced(await sync(f, [{ questionId: q.id, answer: null, clientVersion: 9 }], SA));
    await replaced(await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`, undefined, SA));
    await replaced(await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`, undefined, SA));
    await replaced(await call(f.who, 'POST', `${BASE}/${f.attemptId}/navigate`, { questionId: q.id }, SA));
    await replaced(
      await call(f.who, 'PATCH', `${BASE}/${f.attemptId}/questions/${q.id}/review`, { markedForReview: true }, SA),
    );
    await replaced(await call(f.who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType: 'MANUAL' }, SA));
    await replaced(await event(f, 'TAB_SWITCH', SA));
    // No header at all is refused too, once the attempt has a session.
    await replaced(await put(f, q.id, { answer: null }));
    // Nothing the replaced window sent was applied.
    expect((await answerRows(f))[0]?.answered_at).not.toBeNull();

    // The active window works, and submitting from it finishes the attempt and its session.
    expect((await put(f, q.id, { answer: { optionId: q.wrongOptionId }, clientAnswerVersion: 2 }, SB)).statusCode).toBe(200);
    expect((await call(f.who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType: 'MANUAL' }, SB)).statusCode).toBe(200);
    expect(await sessionRows(f)).toEqual([
      { session_id: SA, status: 'REPLACED' },
      { session_id: SB, status: 'ENDED' },
    ]);
    // A finished attempt answers its final state to anyone with the right to see it.
    const done = data<{ status: string }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`, undefined, SA),
    );
    expect(done.status).toBe('SUBMITTED');
  });

  it('keeps the remaining time on the server clock whatever the session does', async () => {
    const f = await fresh();
    const before = data<Resumed>(await resume(f, SA));
    await age(f, SA);
    const after = data<Resumed>(await resume(f, SB));
    // The clock never paused: the deadline is the one stored on the attempt.
    const row = await attemptRow(f);
    expect(Math.abs(after.remainingTimeSeconds - Math.ceil((row.expires_at.getTime() - Date.now()) / 1000))).toBeLessThanOrEqual(2);
    expect(after.remainingTimeSeconds).toBeLessThanOrEqual(before.remainingTimeSeconds);
  });

  // --- network events ----------------------------------------------------------------------------

  it('records one disconnect and one reconnect per outage, with the session', async () => {
    const f = await fresh();
    await resume(f, SA);
    const post = async (type: string, metadata?: unknown) => (await event(f, type, SA, metadata)).statusCode;
    expect(await post('NETWORK_RECONNECTED')).toBe(202); // nothing to reconnect from
    expect(await post('NETWORK_DISCONNECTED', { connectionType: 'wifi' })).toBe(201);
    expect(await post('NETWORK_DISCONNECTED')).toBe(202); // the same outage
    expect(await post('NETWORK_RECONNECTED', { pendingAnswers: 3 })).toBe(201);
    expect(await post('NETWORK_RECONNECTED')).toBe(202);
    expect(await post('NETWORK_DISCONNECTED')).toBe(201); // a new outage
    const rows = (await eventRows(f)).filter((row) => row.event_type.startsWith('NETWORK_'));
    expect(rows.map((row) => row.event_type)).toEqual([
      'NETWORK_DISCONNECTED',
      'NETWORK_RECONNECTED',
      'NETWORK_DISCONNECTED',
    ]);
    expect(rows.every((row) => row.session_id === SA && row.severity === 'INFO')).toBe(true);
    expect(rows[0]?.details).toEqual({ connectionType: 'wifi' });
    expect(rows[1]?.details).toEqual({ pendingAnswers: 3 });
    // Outages never raise the critical flag.
    expect((await eventRows(f)).some((row) => row.severity === 'CRITICAL')).toBe(false);

    // A claimed time in the future is clamped; the server stamps the real time.
    const future = await call(f.who, 'POST', `${BASE}/${f.attemptId}/proctor-events`, {
      eventType: 'NETWORK_RECONNECTED',
      occurredAt: new Date(Date.now() + 3_600_000).toISOString(),
    }, SA);
    expect(future.statusCode).toBe(201);
  });

  it('does not let a client write the server-side event types', async () => {
    const f = await fresh();
    await resume(f, SA);
    for (const type of ['EXAM_RESUMED', 'SESSION_STARTED', 'SESSION_ENDED']) {
      const response = await event(f, type, SA);
      expect(response.statusCode, type).toBe(400);
    }
    expect((await eventRows(f)).map((row) => row.event_type)).toEqual(['SESSION_STARTED']);
  });
});

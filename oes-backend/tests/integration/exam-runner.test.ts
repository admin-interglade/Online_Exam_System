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
import { ExamEvaluationService } from '../../src/modules/exam-evaluation/index.js';
import { composeAttemptQuestions } from '../../src/modules/exam-runner/exam-runner.composer.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  attachExamQuestions,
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
 * The exam runner (docs/exam-runner-api.md) against PostgreSQL: loading, answering, navigation,
 * the server timer, proctor events and submission with its evaluation. Set TEST_DATABASE_URL to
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

describe.skipIf(!url)('exam runner (PostgreSQL)', () => {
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

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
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
  const answer = (f: Fixture, questionId: string, body: unknown, who = f.who) =>
    call(who, 'PUT', `${BASE}/${f.attemptId}/answers/${questionId}`, body);
  const review = (f: Fixture, questionId: string, marked: boolean, who = f.who) =>
    call(who, 'PATCH', `${BASE}/${f.attemptId}/questions/${questionId}/review`, {
      markedForReview: marked,
    });
  const navigate = (f: Fixture, questionId: string) =>
    call(f.who, 'POST', `${BASE}/${f.attemptId}/navigate`, { questionId });
  const submit = (f: Fixture, submissionType: 'MANUAL' | 'AUTO' = 'MANUAL', who = f.who) =>
    call(who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType });
  const correct = (question: SeededQuestion) => ({
    answer: { optionId: question.correctOptionId },
  });
  const wrong = (question: SeededQuestion) => ({ answer: { optionId: question.wrongOptionId } });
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
  /** Evaluation is asynchronous: a submit only queues it, so tests run the worker first. */
  const evaluateQueued = () =>
    new ExamEvaluationService({
      db: database.db,
      audit: { record: () => Promise.resolve({} as never) },
    }).processEvaluationBatch({ batchSize: 100, concurrency: 4 });
  const resultsOf = async (f: Fixture) => {
    await evaluateQueued();
    return (
      await sql<{
        total_marks: string;
        marks_obtained: string;
        percentage: string;
        correct_count: number;
        incorrect_count: number;
        unanswered_count: number;
        outcome: string;
        status: string;
      }>`select * from results where attempt_id = ${f.attemptId}`.execute(database.db)
    ).rows;
  };
  const expire = (f: Fixture) =>
    sql`update exam_attempts set expires_at = now() - interval '1 minute',
        started_at = now() - interval '50 minutes' where id = ${f.attemptId}`.execute(database.db);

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

  // --- composition ------------------------------------------------------------------------------

  it('composes from the exam’s own questions, grouped by section', async () => {
    const examId = await createExam(null);
    const questions = await Promise.all([choice(), choice(), choice()]);
    await attachExamQuestions(database.db, examId, [
      { id: questions[0].id, section: 'Logic', marks: 2, negative: 0.5 },
      { id: questions[1].id, section: 'Logic', marks: 2, negative: 0.5 },
      { id: questions[2].id, section: null },
    ]);
    const composed = await composeAttemptQuestions(database.db, {
      organizationId: orgA,
      examId,
      categoryId: category,
      examLevelId: level,
      templateVersionId: null,
    });
    expect(composed?.map((q) => [q.position, q.sectionPosition, q.sectionName, q.marks])).toEqual([
      [1, 1, 'Logic', 2],
      [2, 1, 'Logic', 2],
      [3, 2, 'General', 1],
    ]);
    expect(composed?.[0]?.negativeMarks).toBe(0.5);
  });

  it('draws template sections by topic without reusing a question, or reports not ready', async () => {
    const topic = `topic-${run}`;
    await Promise.all(
      Array.from({ length: 3 }, () =>
        createRunnerQuestion(database.db, {
          organizationId: orgA,
          categoryId: category,
          topic: topic.toUpperCase(),
        }),
      ),
    );
    await Promise.all(
      Array.from({ length: 2 }, () =>
        createRunnerQuestion(database.db, {
          organizationId: orgA,
          categoryId: category,
          topic: `other-${run}`,
          type: 'NUMERIC',
        }),
      ),
    );
    const version = await templateVersion({
      navigation: 'FREE',
      negative: 0.25,
      sections: [
        { name: 'Topical', count: 3, marks: 2, topics: [topic] },
        { name: 'Other', count: 2, marks: 1, topics: [`other-${run}`] },
      ],
    });
    const examId = await createExam(version);
    const input = {
      organizationId: orgA,
      examId,
      categoryId: category,
      examLevelId: level,
      templateVersionId: version,
    };
    const composed = await composeAttemptQuestions(database.db, input);
    expect(composed).toHaveLength(5);
    expect(new Set(composed?.map((q) => q.questionId)).size).toBe(5);
    expect(
      composed?.filter((q) => q.sectionPosition === 1).map((q) => [q.marks, q.negativeMarks]),
    ).toEqual([
      [2, 0.25],
      [2, 0.25],
      [2, 0.25],
    ]);

    const tooMany = await templateVersion({
      navigation: 'FREE',
      sections: [{ name: 'Topical', count: 4, marks: 1, topics: [topic] }],
    });
    expect(
      await composeAttemptQuestions(database.db, { ...input, templateVersionId: tooMany }),
    ).toBeNull();
  });

  // --- loading ----------------------------------------------------------------------------------

  it('loads sections and questions with no answer key, labels and a server timer', async () => {
    const f = await attempt({
      sections: [[await choice(), await choice()], [await choice()]],
      proctoring: true,
    });
    const response = await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`);
    expect(response.headers['cache-control']).toContain('no-store');
    const body = data<Loaded>(response);
    expect(body).toMatchObject({
      status: 'IN_PROGRESS',
      navigationMode: 'FREE',
      fullscreenRequired: true,
      warningThresholdsSeconds: [600, 300, 60],
      totals: { questions: 3, answered: 0, markedForReview: 0, notVisited: 3 },
    });
    expect(body.studentName).toMatch(/^Runner Student/);
    expect(body.remainingTimeSeconds).toBeGreaterThan(39 * 60);
    expect(body.remainingTimeSeconds).toBeLessThanOrEqual(40 * 60);
    expect(body.sections.map((s) => [s.name, s.questionCount, s.accessible])).toEqual([
      ['Section 1', 2, true],
      ['Section 2', 1, true],
    ]);
    expect(body.questions.map((q) => q.questionNumber)).toEqual([1, 2, 3]);
    expect(body.questions[0]).toMatchObject({
      sectionId: 'section-1',
      status: 'NOT_VISITED',
      answer: null,
      accessible: true,
    });
    expect(body.questions[0]?.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D']);
    // Nothing that reveals correctness, in any shape.
    expect(response.body).not.toMatch(
      /isCorrect|is_correct|correctOption|answerKey|answer_key|explanation/i,
    );
    expect(response.body).not.toContain('"marks');
  });

  it('does not require fullscreen without proctoring', async () => {
    const f = await attempt({ sections: [[await choice()]] });
    expect((await load(f)).fullscreenRequired).toBe(false);
  });

  // --- ownership and access ---------------------------------------------------------------------

  it('treats another student’s attempt as not found everywhere, and needs a student', async () => {
    const mine = await attempt({ sections: [[await choice()]] });
    const theirs = await attempt({ sections: [[await choice()]] });
    const q = at(mine, 0);
    const stranger = theirs.who;
    const responses = await Promise.all([
      call(stranger, 'GET', `${BASE}/${mine.attemptId}/questions`),
      call(stranger, 'GET', `${BASE}/${mine.attemptId}/status`),
      call(stranger, 'POST', `${BASE}/${mine.attemptId}/navigate`, { questionId: q.id }),
      answer(mine, q.id, correct(q), stranger),
      review(mine, q.id, true, stranger),
      call(stranger, 'POST', `${BASE}/${mine.attemptId}/proctor-events`, {
        eventType: 'TAB_SWITCH',
        occurredAt: new Date().toISOString(),
      }),
      submit(mine, 'MANUAL', stranger),
      call(stranger, 'GET', `${BASE}/${randomUUID()}/questions`),
    ]);
    for (const response of responses) {
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('ATTEMPT_NOT_FOUND');
    }
    expect((await attemptRow(mine)).status).toBe('IN_PROGRESS');
    expect((await call(null, 'GET', `${BASE}/${mine.attemptId}/questions`)).statusCode).toBe(401);
    expect((await call('portal', 'GET', `${BASE}/${mine.attemptId}/questions`)).statusCode).toBe(
      403,
    );
    expect((await call(mine.who, 'GET', `${BASE}/not-a-uuid/questions`)).statusCode).toBe(400);
  });

  // --- answers, review and the palette ----------------------------------------------------------

  it('walks the palette statuses and restores them after a reload', async () => {
    const f = await attempt({ sections: [[await choice(), await choice(), await choice()]] });
    const [q1, q2, q3] = [at(f, 0), at(f, 1), at(f, 2)];

    const opened = data<{ status: string; sectionChanged: boolean }>(await navigate(f, q1.id));
    expect(opened).toMatchObject({ status: 'NOT_ANSWERED', sectionChanged: false });

    const saved = data<{ status: string; savedAt: string; markedForReview: boolean }>(
      await answer(f, q1.id, {
        answer: { optionId: q1.correctOptionId },
        clientTimestamp: new Date().toISOString(),
      }),
    );
    expect(saved).toMatchObject({ status: 'ANSWERED', markedForReview: false });
    expect(saved.savedAt).toMatch(/Z$/);

    expect(
      data<{ status: string; markedForReview: boolean }>(await review(f, q1.id, true)),
    ).toMatchObject({ status: 'ANSWERED_MARKED_FOR_REVIEW', markedForReview: true });
    // Marked without answering, and answered without opening it first.
    expect(data<{ status: string }>(await review(f, q2.id, true)).status).toBe('MARKED_FOR_REVIEW');
    expect(data<{ status: string }>(await answer(f, q3.id, correct(q3))).status).toBe('ANSWERED');

    const reloaded = await load(f);
    const byId = new Map(reloaded.questions.map((q) => [q.questionId, q]));
    expect(byId.get(q1.id)).toMatchObject({
      status: 'ANSWERED_MARKED_FOR_REVIEW',
      answer: { optionId: q1.correctOptionId },
      markedForReview: true,
    });
    expect(byId.get(q2.id)?.status).toBe('MARKED_FOR_REVIEW');
    expect(reloaded.totals).toEqual({
      questions: 3,
      answered: 2,
      markedForReview: 2,
      notVisited: 0,
    });
    expect(reloaded.sections[0]).toMatchObject({ answeredCount: 2, markedForReviewCount: 2 });

    // Clearing keeps the review flag; unmarking a visited, unanswered question falls back.
    expect(data<{ status: string }>(await answer(f, q1.id, { answer: null })).status).toBe(
      'MARKED_FOR_REVIEW',
    );
    expect(data<{ status: string }>(await review(f, q1.id, false)).status).toBe('NOT_ANSWERED');
    expect((await load(f)).questions[0]).toMatchObject({ answer: null, status: 'NOT_ANSWERED' });
  });

  it('keeps one answer row per question when saving repeatedly', async () => {
    const f = await attempt({ sections: [[await choice()]] });
    const q = at(f, 0);
    for (const body of [correct(q), wrong(q), wrong(q), correct(q)]) {
      data(await answer(f, q.id, body));
    }
    data(await answer(f, q.id, { answer: { optionIds: [q.wrongOptionId] } }));
    const rows = await sql<{ selected_option_ids: string[] }>`
      select selected_option_ids from attempt_answers where attempt_id = ${f.attemptId}
    `.execute(database.db);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.selected_option_ids).toEqual([q.wrongOptionId]);
  });

  it('validates answers against the question', async () => {
    const numeric = await createRunnerQuestion(database.db, {
      organizationId: orgA,
      categoryId: category,
      type: 'NUMERIC',
      numericAnswer: 0.5,
    });
    const other = await choice();
    const f = await attempt({ sections: [[await choice(), numeric]] });
    const [first, second] = [at(f, 0), at(f, 1)];

    const foreignOption = await answer(f, first.id, {
      answer: { optionId: other.correctOptionId },
    });
    expect(foreignOption.statusCode).toBe(400);
    expect(errorOf(foreignOption).code).toBe('INVALID_ANSWER');
    expect((await answer(f, first.id, { answer: { text: '5' } })).statusCode).toBe(400);
    expect((await answer(f, second.id, correct(first))).statusCode).toBe(400);
    expect(errorOf(await answer(f, second.id, { answer: { text: 'abc' } })).code).toBe(
      'INVALID_ANSWER',
    );
    expect(
      data<{ status: string }>(await answer(f, second.id, { answer: { text: '1/2' } })).status,
    ).toBe('ANSWERED');
    expect((await load(f)).questions[1]?.answer).toEqual({ text: '1/2' });

    const missing = await answer(f, randomUUID(), correct(first));
    expect(missing.statusCode).toBe(404);
    expect(errorOf(missing).code).toBe('QUESTION_NOT_FOUND');
    expect((await answer(f, other.id, correct(other))).statusCode).toBe(404);
    // Strict bodies and shapes.
    expect(
      (await answer(f, first.id, { answer: { optionId: first.correctOptionId }, extra: 1 }))
        .statusCode,
    ).toBe(400);
    expect((await answer(f, first.id, { answer: { optionId: 'x' } })).statusCode).toBe(400);
    expect(
      (
        await call(f.who, 'PATCH', `${BASE}/${f.attemptId}/questions/${first.id}/review`, {
          markedForReview: 'yes',
        })
      ).statusCode,
    ).toBe(400);
  });

  // --- the timer and the deadline ---------------------------------------------------------------

  it('reports server time; an expired attempt is finalized by the first call that touches it', async () => {
    const f = await attempt({ sections: [[await choice(), await choice()]] });
    data(await answer(f, at(f, 0).id, correct(at(f, 0))));
    const status = data<{
      status: string;
      remainingTimeSeconds: number;
      serverTime: string;
      submittedAt: string | null;
      totals: { answered: number };
    }>(await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`));
    expect(status).toMatchObject({
      status: 'IN_PROGRESS',
      submittedAt: null,
      totals: { answered: 1 },
    });
    expect(Math.abs(new Date(status.serverTime).getTime() - Date.now())).toBeLessThan(5_000);

    await expire(f);
    const late = await answer(f, at(f, 1).id, correct(at(f, 1)));
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).code).toBe('EXAM_TIME_EXPIRED');
    const row = await attemptRow(f);
    expect(row).toMatchObject({ status: 'AUTO_SUBMITTED', submission_type: 'TIMEOUT' });
    expect(row.submitted_at?.getTime()).toBe(row.expires_at.getTime());
    // The refused answer was not stored; the earlier one was evaluated.
    const [result] = await resultsOf(f);
    expect(result).toMatchObject({ correct_count: 1, unanswered_count: 1, status: 'PROVISIONAL' });
    expect(auditEvents.some((e) => e.action === 'exam-attempts.submit.timeout')).toBe(true);

    const after = data<{ status: string; remainingTimeSeconds: number; autoSubmitted: boolean }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`),
    );
    expect(after).toMatchObject({
      status: 'AUTO_SUBMITTED',
      remainingTimeSeconds: 0,
      autoSubmitted: true,
    });
    expect(await load(f)).toMatchObject({ status: 'AUTO_SUBMITTED', questions: [], sections: [] });
    expect(errorOf(await answer(f, at(f, 0).id, correct(at(f, 0)))).code).toBe(
      'EXAM_ALREADY_SUBMITTED',
    );
  });

  it('finalizes an expired attempt when a status call is the first to touch it', async () => {
    const f = await attempt({ sections: [[await choice()]] });
    await expire(f);
    expect(
      data<{ status: string }>(await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`)).status,
    ).toBe('AUTO_SUBMITTED');
    expect(await resultsOf(f)).toHaveLength(1);
  });

  // --- navigation modes -------------------------------------------------------------------------

  it('lets a FREE exam open any section', async () => {
    const f = await attempt({ sections: [[await choice()], [await choice()], [await choice()]] });
    const last = at(f, 2);
    expect(data<{ sectionChanged: boolean }>(await navigate(f, last.id)).sectionChanged).toBe(
      false,
    );
    expect(data(await answer(f, last.id, correct(last)))).toBeTruthy();
    expect((await load(f)).sections.every((s) => s.accessible)).toBe(true);
  });

  it('enforces SEQUENTIAL sections on the server and hides closed ones', async () => {
    const f = await attempt({
      sections: [[await choice(), await choice()], [await choice()], [await choice()]],
      navigation: 'LOCKED_SEQUENTIAL',
    });
    const [a1, a2, b1, c1] = [at(f, 0), at(f, 1), at(f, 2), at(f, 3)];
    const first = await load(f);
    expect(first).toMatchObject({ navigationMode: 'SEQUENTIAL', currentSectionId: 'section-1' });
    expect(first.sections.map((s) => s.accessible)).toEqual([true, false, false]);
    expect(first.questions[2]).toMatchObject({
      accessible: false,
      questionText: null,
      options: [],
      answer: null,
    });
    expect(first.questions[0]?.questionText).toEqual(expect.any(String));

    // Inside the section anything goes; later sections are closed, writes included.
    expect(data(await navigate(f, a2.id))).toBeTruthy();
    for (const denied of [
      await answer(f, b1.id, correct(b1)),
      await review(f, b1.id, true),
      await navigate(f, c1.id),
    ]) {
      expect(denied.statusCode).toBe(403);
      expect(errorOf(denied).code).toBe('SECTION_ACCESS_DENIED');
    }
    expect((await attemptRow(f)).current_section_position).toBe(1);

    // Only the next section opens, and then the first one is closed for good.
    expect(
      data<{ sectionChanged: boolean; currentSectionId: string }>(await navigate(f, b1.id)),
    ).toMatchObject({ sectionChanged: true, currentSectionId: 'section-2' });
    expect((await answer(f, a1.id, correct(a1))).statusCode).toBe(403);
    expect(errorOf(await navigate(f, a1.id)).code).toBe('SECTION_ACCESS_DENIED');
    expect(data(await answer(f, b1.id, correct(b1)))).toBeTruthy();

    const second = await load(f);
    expect(second.currentSectionId).toBe('section-2');
    expect(second.sections.map((s) => s.accessible)).toEqual([false, true, false]);
    expect(second.questions[0]?.questionText).toBeNull();
    expect(second.questions[2]?.questionText).toEqual(expect.any(String));
    expect(second.questions[2]?.answer).toEqual({ optionId: b1.correctOptionId });
  });

  // --- proctor events ---------------------------------------------------------------------------

  it('records proctor events with severity, clamps their time and caps the volume', async () => {
    const f = await attempt({ sections: [[await choice()]], proctoring: true });
    const send = (eventType: string, occurredAt = new Date().toISOString(), metadata?: unknown) =>
      call(f.who, 'POST', `${BASE}/${f.attemptId}/proctor-events`, {
        eventType,
        occurredAt,
        metadata,
      });
    const severities: string[] = [];
    for (const type of [
      'WINDOW_BLUR',
      'FULLSCREEN_EXIT',
      'TAB_SWITCH',
      'FULLSCREEN_EXIT',
      'COPY_PASTE',
    ]) {
      expect(
        data<{ recorded: boolean }>(await send(type, undefined, { durationSeconds: 8 }), 201)
          .recorded,
      ).toBe(true);
      const row = await sql<{ severity: string }>`
        select severity from proctoring_events where attempt_id = ${f.attemptId}
        order by created_at desc, id limit 1`.execute(database.db);
      severities.push(row.rows[0]?.severity ?? '');
    }
    // COPY_PASTE is a violation too (docs/exam-submission-api.md): from the third on, all are CRITICAL.
    expect(severities).toEqual(['INFO', 'WARNING', 'WARNING', 'CRITICAL', 'CRITICAL']);

    // A claimed time in the future or before the start is clamped into the attempt.
    await send('OTHER', new Date(Date.now() + 3_600_000).toISOString());
    await send('OTHER', new Date(Date.now() - 3 * 3_600_000).toISOString());
    const times = await sql<{ occurred_at: Date; created_at: Date }>`
      select occurred_at, created_at from proctoring_events
      where attempt_id = ${f.attemptId} and event_type = 'OTHER'`.execute(database.db);
    const started = (
      await sql<{ started_at: Date }>`
        select started_at from exam_attempts where id = ${f.attemptId}`.execute(database.db)
    ).rows[0]?.started_at;
    expect(times.rows).toHaveLength(2);
    for (const row of times.rows) {
      expect(row.occurred_at.getTime()).toBeLessThanOrEqual(row.created_at.getTime() + 1_000);
      expect(row.occurred_at.getTime()).toBeGreaterThanOrEqual(started?.getTime() ?? 0);
    }

    expect((await send('NOPE')).statusCode).toBe(400);
    expect((await send('OTHER', 'yesterday')).statusCode).toBe(400);
    expect((await send('OTHER', undefined, { a: { nested: 1 } })).statusCode).toBe(400);

    // The cap: further events are accepted with 202 and dropped.
    await sql`
      insert into proctoring_events
        (organization_id, attempt_id, event_type, severity, occurred_at, retention_until)
      select ${orgA}, ${f.attemptId}, 'OTHER', 'INFO', now(), now() + interval '1 day'
      from generate_series(1, 200)`.execute(database.db);
    expect(data<{ recorded: boolean }>(await send('TAB_SWITCH'), 202).recorded).toBe(false);

    // A critical event is flagged for review when the exam is finalized, and events then stop.
    data(await submit(f));
    expect(auditEvents.some((e) => e.action === 'exam-attempts.proctor-flagged')).toBe(true);
    const finished = await send('TAB_SWITCH');
    expect(finished.statusCode).toBe(409);
    expect(errorOf(finished).code).toBe('ATTEMPT_NOT_ACTIVE');
  });

  it('records browser activity once per event id, validates its metadata and reports the count', async () => {
    const f = await attempt({ sections: [[await choice()]], proctoring: true });
    const send = (body: Record<string, unknown>) =>
      call(f.who, 'POST', `${BASE}/${f.attemptId}/proctor-events`, {
        occurredAt: new Date().toISOString(),
        ...body,
      });
    type Result = {
      recorded: boolean;
      duplicate: boolean;
      violation: boolean;
      violationCount: number;
      maxViolations: number;
      severity: string | null;
    };

    const first = data<Result>(
      await send({ eventType: 'RIGHT_CLICK', eventId: 'evt-right-0001' }),
      201,
    );
    expect(first).toMatchObject({
      recorded: true,
      duplicate: false,
      violation: true,
      violationCount: 1,
    });
    expect(first.maxViolations).toBeGreaterThan(0);

    // A retry with the same id (a lost response, an offline replay) is stored once.
    const retry = data<Result>(
      await send({ eventType: 'RIGHT_CLICK', eventId: 'evt-right-0001' }),
      200,
    );
    expect(retry).toMatchObject({
      recorded: true,
      duplicate: true,
      violationCount: 1,
      severity: 'WARNING',
    });

    const shortcut = data<Result>(
      await send({
        eventType: 'KEYBOARD_SHORTCUT',
        eventId: 'evt-key-0001',
        metadata: { shortcut: 'PRINT_SCREEN' },
      }),
      201,
    );
    expect(shortcut).toMatchObject({ violation: true, violationCount: 2 });

    // Signals for the reviewer, not violations.
    const resize = data<Result>(
      await send({ eventType: 'WINDOW_RESIZE', metadata: { width: 800, height: 600 } }),
      201,
    );
    expect(resize).toMatchObject({ violation: false, violationCount: 2, severity: 'INFO' });
    expect(
      data<Result>(
        await send({ eventType: 'PAGE_RELOAD', metadata: { navigationType: 'reload' } }),
        201,
      ),
    ).toMatchObject({ violation: false, severity: 'WARNING' });
    expect(
      data<Result>(
        await send({ eventType: 'MULTIPLE_DISPLAYS', metadata: { extended: true } }),
        201,
      ),
    ).toMatchObject({ violation: false, severity: 'WARNING' });

    // The client time is kept as sent; the stored time is clamped; the event id is stored.
    const claimed = new Date(Date.now() + 3_600_000).toISOString();
    data(await send({ eventType: 'OTHER', eventId: 'evt-future-01', occurredAt: claimed }), 201);
    const stored = await sql<{ occurred_at: Date; client_occurred_at: Date; created_at: Date }>`
      select occurred_at, client_occurred_at, created_at from proctoring_events
      where attempt_id = ${f.attemptId} and client_event_id = 'evt-future-01'`.execute(database.db);
    expect(stored.rows[0]?.client_occurred_at.toISOString()).toBe(claimed);
    expect(stored.rows[0]?.occurred_at.getTime()).toBeLessThanOrEqual(
      (stored.rows[0]?.created_at.getTime() ?? 0) + 1_000,
    );
    const rows = await sql<{ n: string }>`
      select count(*) as n from proctoring_events
      where attempt_id = ${f.attemptId} and client_event_id = 'evt-right-0001'`.execute(
      database.db,
    );
    expect(rows.rows[0]?.n).toBe('1');

    // Metadata must fit the type.
    for (const body of [
      { eventType: 'KEYBOARD_SHORTCUT', metadata: { shortcut: 'ALT_TAB' } },
      { eventType: 'RIGHT_CLICK', metadata: { x: 10 } },
      { eventType: 'WINDOW_RESIZE', metadata: { width: 'wide' } },
      { eventType: 'COPY_PASTE', metadata: { action: 'drag' } },
      { eventType: 'MULTIPLE_DISPLAYS', metadata: { extended: 'yes' } },
      { eventType: 'TAB_SWITCH', eventId: 'short' },
    ]) {
      expect((await send(body)).statusCode).toBe(400);
    }

    // The attempt payload carries the policy and the server's count.
    const attemptView = data<{ proctoring: Record<string, unknown> }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`),
    );
    expect(attemptView.proctoring).toMatchObject({ enabled: true, violationCount: 2 });
  });

  // --- submission and evaluation ----------------------------------------------------------------

  it('submits idempotently, locks the attempt and evaluates with negative marking', async () => {
    const f = await attempt({
      sections: [
        [await choice(), await choice()],
        [await choice(), await choice()],
      ],
      marks: 2,
      negative: 0.5,
    });
    const [q1, q2, q3, q4] = [at(f, 0), at(f, 1), at(f, 2), at(f, 3)];
    data(await answer(f, q1.id, correct(q1)));
    data(await answer(f, q2.id, correct(q2)));
    data(await answer(f, q3.id, wrong(q3)));
    data(await review(f, q3.id, true));
    // The fourth question stays unanswered.

    const submitted = data<{
      status: string;
      submittedAt: string;
      autoSubmitted: boolean;
      answeredCount: number;
      unansweredCount: number;
      markedForReviewCount: number;
    }>(await submit(f));
    expect(submitted).toMatchObject({
      status: 'SUBMITTED',
      autoSubmitted: false,
      answeredCount: 3,
      unansweredCount: 1,
      markedForReviewCount: 1,
    });
    expect(submitted.submittedAt).toMatch(/Z$/);

    // Section 1: 2 correct x 2 = 4 of 4; section 2: -0.5, floored at 0 (negative section scores
    // are off by default, docs/exam-evaluation-api.md): 4 of 8.
    const [result] = await resultsOf(f);
    expect(result).toMatchObject({
      total_marks: '8.00',
      marks_obtained: '4.00',
      percentage: '50.00',
      correct_count: 2,
      incorrect_count: 1,
      unanswered_count: 1,
      outcome: 'PASS',
      status: 'PROVISIONAL',
    });
    const marks = await sql<{
      question_id: string;
      is_correct: boolean | null;
      marks_awarded: string | null;
    }>`select question_id, is_correct, marks_awarded from attempt_answers
       where attempt_id = ${f.attemptId}`.execute(database.db);
    const awarded = new Map(marks.rows.map((row) => [row.question_id, row]));
    expect(awarded.get(q1.id)).toMatchObject({ is_correct: true, marks_awarded: '2.00' });
    expect(awarded.get(q3.id)).toMatchObject({ is_correct: false, marks_awarded: '-0.50' });
    const sections = await sql<{ section: string; marks_obtained: string; total_marks: string }>`
      select s.section, s.marks_obtained, s.total_marks from result_section_scores s
      join results r on r.id = s.result_id
      where r.attempt_id = ${f.attemptId} order by s.section`.execute(database.db);
    expect(sections.rows.map((row) => [row.section, row.marks_obtained, row.total_marks])).toEqual([
      ['Section 1', '4.00', '4.00'],
      ['Section 2', '0.00', '4.00'],
    ]);

    // Repeating the submit returns the stored values and creates nothing.
    const again = data<{ submittedAt: string; status: string }>(await submit(f, 'AUTO'));
    expect(again).toMatchObject({ status: 'SUBMITTED', submittedAt: submitted.submittedAt });
    expect(await resultsOf(f)).toHaveLength(1);
    expect(await attemptRow(f)).toMatchObject({ status: 'SUBMITTED', submission_type: 'MANUAL' });

    // Locked: nothing can change any more.
    for (const locked of [
      await answer(f, q4.id, correct(q4)),
      await review(f, q4.id, true),
      await navigate(f, q4.id),
    ]) {
      expect(locked.statusCode).toBe(409);
      expect(errorOf(locked).code).toBe('EXAM_ALREADY_SUBMITTED');
    }
    expect(
      data<{ status: string; submittedAt: string }>(
        await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`),
      ),
    ).toMatchObject({ status: 'SUBMITTED', submittedAt: submitted.submittedAt });
  });

  it('never lets negative marking push the score below zero, and fails below the pass mark', async () => {
    const f = await attempt({ sections: [[await choice(), await choice()]], negative: 1 });
    for (const q of f.questions) data(await answer(f, q.id, wrong(q)));
    data(await submit(f, 'AUTO'));
    const [result] = await resultsOf(f);
    expect(result).toMatchObject({ marks_obtained: '0.00', percentage: '0.00', outcome: 'FAIL' });
    // The server decides the type: a submit before the deadline is MANUAL even when the browser
    // timer asked for AUTO.
    expect((await attemptRow(f)).submission_type).toBe('MANUAL');
  });

  it('treats a submit that arrives after the deadline as an automatic one', async () => {
    const f = await attempt({ sections: [[await choice()]] });
    data(await answer(f, at(f, 0).id, correct(at(f, 0))));
    await expire(f);
    const result = data<{ status: string; autoSubmitted: boolean; answeredCount: number }>(
      await submit(f, 'MANUAL'),
    );
    expect(result).toMatchObject({
      status: 'AUTO_SUBMITTED',
      autoSubmitted: true,
      answeredCount: 1,
    });
    expect((await attemptRow(f)).submission_type).toBe('TIMEOUT');
    expect(await resultsOf(f)).toHaveLength(1);
    expect(
      (await call(f.who, 'POST', `${BASE}/${f.attemptId}/submit`, { submissionType: 'LATER' }))
        .statusCode,
    ).toBe(400);
  });
});

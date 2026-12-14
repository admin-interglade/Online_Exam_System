import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  enqueueEvaluationJob,
  ExamEvaluationService,
} from '../../src/modules/exam-evaluation/index.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import {
  createQueueRuntime,
  jobWakeHandler,
  OutboxRelay,
  QueueConsumer,
} from '../../src/queue/index.js';
import { createTestOrganization } from '../helpers/database.js';
import { createRunnerQuestion, type SeededQuestion } from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Exam evaluation (docs/exam-evaluation-api.md) against PostgreSQL: the asynchronous job queue,
 * scoring, ranking, publication, the student result and re-evaluation. Set TEST_DATABASE_URL to
 * enable. Students carry no tenant, like real sessions.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const STUDENT_BASE = '/api/v1/student/exam-attempts';
const ADMIN_BASE = '/api/v1/admin/exams';

type Pattern = 'right' | 'wrong' | 'blank';

interface ErrorBody {
  error: { code: string; message: string; details?: { field: string; issue: string }[] };
}
interface Fixture {
  who: string;
  examId: string;
  attemptId: string;
  studentId: string;
}
interface ExamFixture {
  examId: string;
  questions: SeededQuestion[];
}

describe.skipIf(!url)('exam evaluation (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const audited: AuditInput[] = [];
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let category: string;
  let categoryTwo: string;
  let level: string;

  const auditor: Auditor = {
    record: (input: AuditInput) => {
      audited.push(input);
      return Promise.resolve({} as never);
    },
  };
  const service = (now?: () => Date) =>
    new ExamEvaluationService({ db: database.db, audit: auditor, ...(now ? { now } : {}) });
  /** Runs the worker until the queue is empty (what the polling job does). */
  async function drain(workerId = 'test-worker') {
    let claimed = 0;
    for (;;) {
      const batch = await service().processEvaluationBatch({
        batchSize: 50,
        concurrency: 4,
        workerId,
      });
      claimed += batch.claimed;
      if (batch.claimed === 0) return claimed;
    }
  }

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, organizationId = orgA): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `ev.${run}.${n}@example.com`,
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
          organization_id: organizationId,
          school_id: null,
          school_name_other: 'Test School',
          full_name: `Evaluation Student ${n}`,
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
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  interface ExamOptions {
    questionCount?: number;
    /** Question number (1-based) at which section 2 starts; none = one section. */
    sectionTwoFrom?: number;
    marks?: number;
    negative?: number;
    passPercentage?: number | null;
    progression?: { type: 'NONE' | 'RANK' | 'PERCENTILE'; value: number | null };
    scoringConfig?: Record<string, unknown> | null;
    sectionMinimum?: number | null;
  }

  async function createExam(
    options: ExamOptions = {},
  ): Promise<ExamFixture & { options: ExamOptions }> {
    sequence += 1;
    const template = await database.db
      .insertInto('exam_templates')
      .values({ organization_id: orgA })
      .returning('id')
      .executeTakeFirstOrThrow();
    const progression = options.progression ?? { type: 'NONE', value: null };
    const version = await database.db
      .insertInto('exam_template_versions')
      .values({
        organization_id: orgA,
        template_id: template.id,
        version_number: 1,
        status: 'DRAFT',
        name: `Evaluation template ${String(sequence)}`,
        category_id: category,
        exam_level_id: level,
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: 'FREE',
        negative_marking_enabled: (options.negative ?? 0) > 0,
        negative_marks: (options.negative ?? 0) > 0 ? (options.negative ?? 0) : null,
        overall_pass_percentage: options.passPercentage ?? null,
        progression_type: progression.type,
        progression_value: progression.value,
        scoring_config:
          options.scoringConfig === undefined || options.scoringConfig === null
            ? null
            : JSON.stringify(options.scoringConfig),
        validation: null,
        validated_at: null,
        published_at: null,
        published_by: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sections = options.sectionTwoFrom ? 2 : 1;
    for (let position = 1; position <= sections; position += 1) {
      await sql`
        insert into exam_template_sections
          (version_id, position, name, question_count, topics, marks_per_question, minimum_score)
        values (${version.id}, ${position}, ${`Section ${String(position)}`}, 2, '[]'::jsonb,
                ${options.marks ?? 1},
                ${position === 2 && options.sectionMinimum ? options.sectionMinimum : null})
      `.execute(database.db);
    }
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `EV-${run}-${String(sequence)}`,
        title: `Evaluation exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 30 * MINUTE),
        ends_at: new Date(Date.now() + 120 * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        cancelled_at: null,
        proctoring_enabled: true,
        template_version_id: version.id,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const questions: SeededQuestion[] = [];
    for (let index = 0; index < (options.questionCount ?? 4); index += 1) {
      questions.push(
        await createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
      );
    }
    return { examId: exam.id, questions, options };
  }

  /** A running attempt with saved answers; `submit` sends it through the real endpoint. */
  async function attempt(
    exam: ExamFixture & { options: ExamOptions },
    pattern: Pattern[],
  ): Promise<Fixture> {
    const principal = await createUser(ROLES.STUDENT);
    const who = `student-${String(principals.size)}`;
    principals.set(who, principal);
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${exam.examId}, ${principal.userId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at)
      values (${orgA}, ${exam.examId}, ${principal.userId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)}, ${new Date(Date.now() + 40 * MINUTE)})
      returning id
    `.execute(database.db);
    const attemptId = inserted.rows[0]?.id ?? '';
    const marks = exam.options.marks ?? 1;
    const negative = exam.options.negative ?? 0;
    for (const [index, question] of exam.questions.entries()) {
      const second =
        exam.options.sectionTwoFrom !== undefined && index + 1 >= exam.options.sectionTwoFrom;
      await sql`
        insert into exam_attempt_questions
          (attempt_id, question_id, position, section_position, section_name, marks, negative_marks)
        values (${attemptId}, ${question.id}, ${index + 1}, ${second ? 2 : 1},
                ${second ? 'Section 2' : 'Section 1'}, ${marks}, ${negative})
      `.execute(database.db);
      const answer = pattern[index] ?? 'blank';
      if (answer !== 'blank') {
        const option = answer === 'right' ? question.correctOptionId : question.wrongOptionId;
        await sql`
          insert into attempt_answers (attempt_id, question_id, selected_option_ids, answered_at)
          values (${attemptId}, ${question.id}, ${[option ?? '']}::uuid[], now())
        `.execute(database.db);
      }
    }
    return { who, examId: exam.examId, attemptId, studentId: principal.userId };
  }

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
  const submit = (f: Fixture) =>
    call(f.who, 'POST', `${STUDENT_BASE}/${f.attemptId}/submit`, { submissionType: 'MANUAL' });
  const resultOf = (f: Fixture, who = f.who) =>
    call(who, 'GET', `${STUDENT_BASE}/${f.attemptId}/result`);
  /** Not published: 409 RESULT_NOT_PUBLISHED and nothing but the error (no value at all). */
  const expectNotPublished = (response: InjectResponse) => {
    expect(response.statusCode, response.body).toBe(409);
    expect(errorOf(response).code).toBe('RESULT_NOT_PUBLISHED');
    expect(errorOf(response).message).toBe('Your result has not been published yet.');
    expect(response.body).not.toMatch(/score|marks|rank|percent|qualif|section/i);
  };

  /** A submitted attempt (the job is queued, nothing evaluated). */
  async function submitted(exam: ExamFixture & { options: ExamOptions }, pattern: Pattern[]) {
    const f = await attempt(exam, pattern);
    data(await submit(f));
    return f;
  }

  const evaluationsOf = (attemptId: string) =>
    sql<{
      id: string;
      evaluation_version: number;
      answer_key_version: number;
      is_active: boolean;
      status: string;
      score: string;
      maximum_marks: string;
      percentage: string;
      result: string;
      qualification_status: string;
      next_level_code: string | null;
      config_snapshot: Record<string, unknown>;
    }>`select * from exam_evaluations where attempt_id = ${attemptId} order by evaluation_version`
      .execute(database.db)
      .then((result) => result.rows);
  const jobsOf = (attemptId: string) =>
    sql<{
      id: string;
      status: string;
      kind: string;
      priority: number;
      attempts: number;
      max_attempts: number;
      answer_key_version: number;
      run_after: Date;
      last_error_code: string | null;
      locked_by: string | null;
    }>`select * from exam_evaluation_jobs where attempt_id = ${attemptId} order by answer_key_version`
      .execute(database.db)
      .then((result) => result.rows);
  const resultRow = (attemptId: string) =>
    sql<{
      marks_obtained: string;
      total_marks: string;
      percentage: string;
      outcome: string;
      status: string;
      rank: number | null;
      percentile: string | null;
    }>`select * from results where attempt_id = ${attemptId}`
      .execute(database.db)
      .then((result) => result.rows[0]);
  const rankingOf = (attemptId: string) =>
    sql<{
      overall_rank: number;
      overall_total: number;
      category_rank: number | null;
      category_total: number | null;
      school_rank: number | null;
      school_total: number | null;
      percentile: string;
    }>`select r.* from exam_rankings r join exam_evaluations e on e.id = r.evaluation_id
       where e.attempt_id = ${attemptId} and e.is_active`
      .execute(database.db)
      .then((result) => result.rows[0]);

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const makeCategory = async (code: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: orgA,
            code: `${code}-${run}`,
            name: `${code} ${run}`,
            min_age: 9,
            max_age: 12,
            min_grade: 4,
            max_grade: 6,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    category = await makeCategory('EV1');
    categoryTwo = await makeCategory('EV2');
    level = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: 'Level 1', name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    await database.db
      .insertInto('exam_levels')
      .values({ organization_id: orgA, code: 'Level 2', name: 'Level 2', sequence: 2 })
      .execute();
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('schoolAdmin', await createUser(ROLES.SCHOOL_ADMIN));
    principals.set('portalOther', await createUser(ROLES.PORTAL_ADMIN, orgB));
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
    await sql`create function park_emails_${sql.raw(run)}() returns trigger as $$
      begin
        if new.organization_id = '${sql.raw(orgA)}'::uuid then
          new.next_attempt_at := now() + interval '10 years';
        end if;
        return new;
      end $$ language plpgsql`.execute(database.db);
    await sql`create trigger trg_park_emails_${sql.raw(run)} before insert on email_notifications
      for each row execute function park_emails_${sql.raw(run)}()`.execute(database.db);
  }, 60_000);

  afterAll(async () => {
    await sql`drop trigger if exists trg_park_emails_${sql.raw(run)} on email_notifications`.execute(
      database.db,
    );
    await sql`drop function if exists park_emails_${sql.raw(run)}()`.execute(database.db);
    await sql`delete from email_notifications where organization_id = ${orgA}`.execute(database.db);
    await app.close();
    await database.close();
  });

  // --- queueing -----------------------------------------------------------------------------------

  it('queues the evaluation when the exam is submitted and does not evaluate inside the request', async () => {
    const exam = await createExam();
    const f = await submitted(exam, ['right', 'right', 'wrong', 'blank']);
    expect(await jobsOf(f.attemptId)).toMatchObject([
      { status: 'QUEUED', kind: 'INITIAL', priority: 100, answer_key_version: 1, attempts: 0 },
    ]);
    expect(await evaluationsOf(f.attemptId)).toEqual([]);
    expect(await resultRow(f.attemptId)).toBeUndefined();
    expectNotPublished(await resultOf(f));
  });

  it('records a job.available outbox event with the submission and evaluates it through the queue', async () => {
    const exam = await createExam();
    const f = await submitted(exam, ['right', 'right', 'wrong', 'blank']);
    const [job] = await jobsOf(f.attemptId);
    if (!job) throw new Error('job missing');
    const { rows: events } = await sql<{
      id: string;
      queue: string;
      message_type: string;
      status: string;
      organization_id: string;
      payload: unknown;
    }>`select * from outbox_events where payload ->> 'jobId' = ${job.id}`.execute(database.db);
    expect(events).toMatchObject([
      {
        queue: 'exam.evaluation',
        message_type: 'job.available',
        status: 'PENDING',
        organization_id: orgA,
        payload: { source: 'exam_evaluation_jobs', jobId: job.id },
      },
    ]);
    const event = events[0];
    if (!event) throw new Error('event missing');

    const runtime = createQueueRuntime(testConfig(), database.db, new NoopMetricsRecorder());
    const relay = new OutboxRelay(database.db, runtime.publisher, pino({ level: 'silent' }), 500);
    while (await relay.runOnce()) {
      /* drain */
    }
    const settings = runtime.settings.get('exam.evaluation');
    if (!settings) throw new Error('settings missing');
    const consumer = new QueueConsumer({
      settings,
      broker: runtime.broker,
      deadLetters: runtime.deadLetters,
      handler: jobWakeHandler([
        {
          name: 'exam-evaluation-worker',
          queue: { name: 'exam.evaluation', source: 'exam_evaluation_jobs' },
          runOnce: async () =>
            (await service().processEvaluationBatch({ batchSize: 25 })).claimed >= 25,
        },
      ]),
      logger: pino({ level: 'silent' }),
      metrics: new NoopMetricsRecorder(),
      pollIntervalMs: 20,
    });
    let delivery;
    for (let round = 0; round < 50 && !delivery; round += 1) {
      for (const received of await runtime.broker.receive('exam.evaluation', 10, 30_000)) {
        if (received.brokerMessageId === event.id) delivery = received;
        else await runtime.broker.retry(received, 0, 'not this test');
      }
    }
    if (!delivery) throw new Error('message never arrived');
    expect(await consumer.handle(delivery)).toBe('acked');
    expect((await jobsOf(f.attemptId))[0]?.status).toBe('COMPLETED');
    expect(await evaluationsOf(f.attemptId)).toMatchObject([
      { status: 'COMPLETED', score: '2.00' },
    ]);
    const after = await sql<{ status: string }>`
      select status from outbox_events where id = ${event.id}
    `.execute(database.db);
    expect(after.rows[0]?.status).toBe('PUBLISHED');
  });

  it('keeps one job per attempt and answer key version, however often it is queued', async () => {
    const exam = await createExam();
    const f = await submitted(exam, ['right']);
    const queueAgain = () =>
      withTransaction(database.db, (trx) =>
        enqueueEvaluationJob(trx, {
          organizationId: orgA,
          attemptId: f.attemptId,
          examId: f.examId,
        }),
      );
    expect(await queueAgain()).toBe(false);
    expect(await queueAgain()).toBe(false);
    // A second submit changes nothing either.
    data(await submit(f));
    expect(await jobsOf(f.attemptId)).toHaveLength(1);
  });

  // --- scoring ------------------------------------------------------------------------------------

  it('evaluates a queued attempt: evaluation, question, section and result rows', async () => {
    const exam = await createExam({
      questionCount: 4,
      sectionTwoFrom: 3,
      marks: 2,
      negative: 0.5,
      scoringConfig: { scorePrecision: 1 },
    });
    const f = await submitted(exam, ['right', 'right', 'wrong', 'blank']);
    expect(await drain()).toBeGreaterThanOrEqual(1);

    const [evaluation, ...rest] = await evaluationsOf(f.attemptId);
    expect(rest).toEqual([]);
    expect(evaluation).toMatchObject({
      evaluation_version: 1,
      answer_key_version: 1,
      is_active: true,
      status: 'COMPLETED',
      // Section 1: 2 + 2 = 4 of 4. Section 2: -0.5 floored at 0 of 4. Total 4 of 8.
      score: '4.00',
      maximum_marks: '8.00',
      result: 'PASS',
      qualification_status: 'QUALIFIED',
      next_level_code: 'Level 2',
    });
    expect(evaluation?.config_snapshot).toMatchObject({ scorePrecision: 1 });
    const questions = await sql<{
      final_marks: string;
      is_correct: boolean | null;
      negative_marks: string;
    }>`
      select final_marks, is_correct, negative_marks from exam_evaluation_questions
      where evaluation_id = ${evaluation?.id ?? ''} order by position`.execute(database.db);
    expect(
      questions.rows.map((row) => [row.is_correct, row.final_marks, row.negative_marks]),
    ).toEqual([
      [true, '2.00', '0.00'],
      [true, '2.00', '0.00'],
      [false, '-0.50', '0.50'],
      [null, '0.00', '0.00'],
    ]);
    const sections = await sql<{ section_position: number; score: string; maximum_marks: string }>`
      select section_position, score, maximum_marks from exam_evaluation_sections
      where evaluation_id = ${evaluation?.id ?? ''} order by section_position`.execute(database.db);
    expect(
      sections.rows.map((row) => [row.section_position, row.score, row.maximum_marks]),
    ).toEqual([
      [1, '4.00', '4.00'],
      [2, '0.00', '4.00'],
    ]);
    expect(await resultRow(f.attemptId)).toMatchObject({
      marks_obtained: '4.00',
      total_marks: '8.00',
      percentage: '50.00',
      outcome: 'PASS',
      status: 'PROVISIONAL',
    });
    expect((await jobsOf(f.attemptId))[0]).toMatchObject({ status: 'COMPLETED', attempts: 1 });
    const answers = await sql<{ is_correct: boolean | null; marks_awarded: string | null }>`
      select is_correct, marks_awarded from attempt_answers where attempt_id = ${f.attemptId}
      order by marks_awarded desc`.execute(database.db);
    expect(answers.rows.map((row) => row.marks_awarded)).toEqual(['2.00', '2.00', '-0.50']);
  });

  it('decides pass and fail from the template: overall percentage and section minimums', async () => {
    const strict = await createExam({
      questionCount: 4,
      sectionTwoFrom: 3,
      passPercentage: 50,
      sectionMinimum: 2,
    });
    // 3 of 4 overall (75%) but section 2 has only 1 mark against a minimum of 2.
    const lowSection = await submitted(strict, ['right', 'right', 'right', 'wrong']);
    const high = await submitted(strict, ['right', 'wrong', 'right', 'right']);
    const low = await submitted(strict, ['wrong', 'wrong', 'right', 'blank']);
    await drain();
    expect((await evaluationsOf(lowSection.attemptId))[0]).toMatchObject({
      result: 'FAIL',
      qualification_status: 'NOT_QUALIFIED',
      next_level_code: null,
    });
    expect((await evaluationsOf(high.attemptId))[0]?.result).toBe('PASS');
    expect((await evaluationsOf(low.attemptId))[0]?.result).toBe('FAIL');
    expect((await resultRow(low.attemptId))?.outcome).toBe('FAIL');
  });

  // --- workers ------------------------------------------------------------------------------------

  it('lets several workers share the queue without evaluating an attempt twice', async () => {
    await drain();
    const exam = await createExam();
    const attempts: Fixture[] = [];
    for (let index = 0; index < 12; index += 1) {
      attempts.push(await submitted(exam, ['right', 'wrong', 'right', 'blank']));
    }
    const sweeps = await Promise.all(
      ['w-a', 'w-b', 'w-c', 'w-d'].map(async (workerId) => {
        let claimed = 0;
        for (;;) {
          const batch = await service().processEvaluationBatch({
            batchSize: 3,
            concurrency: 2,
            workerId,
          });
          claimed += batch.claimed;
          if (batch.claimed === 0) return claimed;
        }
      }),
    );
    expect(sweeps.reduce((sum, value) => sum + value, 0)).toBeGreaterThanOrEqual(12);
    for (const f of attempts) {
      const evaluations = await evaluationsOf(f.attemptId);
      expect(evaluations).toHaveLength(1);
      expect(evaluations[0]).toMatchObject({ is_active: true, evaluation_version: 1 });
      expect(await jobsOf(f.attemptId)).toMatchObject([{ status: 'COMPLETED', attempts: 1 }]);
    }
  });

  it('retries a failing job with backoff, dead-letters it, never fails the student, and retries on request', async () => {
    await drain();
    const exam = await createExam();
    const f = await submitted(exam, ['right', 'right', 'wrong', 'blank']);
    await sql`create function fail_eval_${sql.raw(run)}() returns trigger as $$
      begin
        if new.attempt_id = '${sql.raw(f.attemptId)}'::uuid then
          raise exception 'simulated evaluation failure';
        end if;
        return new;
      end $$ language plpgsql`.execute(database.db);
    await sql`create trigger trg_fail_eval_${sql.raw(run)} before insert on exam_evaluations
      for each row execute function fail_eval_${sql.raw(run)}()`.execute(database.db);
    try {
      const start = Date.now();
      const first = await service(() => new Date(start)).processEvaluationBatch({ batchSize: 50 });
      expect(first.retrying).toBeGreaterThanOrEqual(1);
      const [afterFirst] = await jobsOf(f.attemptId);
      expect(afterFirst).toMatchObject({
        status: 'RETRYING',
        attempts: 1,
        last_error_code: 'EVALUATION_ERROR',
      });
      // At least the first backoff step (15 s) away.
      expect((afterFirst?.run_after.getTime() ?? 0) - start).toBeGreaterThanOrEqual(15_000);
      expect(await evaluationsOf(f.attemptId)).toEqual([]);

      // Not due yet: nothing is claimed.
      const early = await service(() => new Date(start + 1_000)).processEvaluationBatch({
        batchSize: 50,
      });
      expect(early.claimed).toBe(0);

      await sql`update exam_evaluation_jobs set max_attempts = 2 where attempt_id = ${f.attemptId}`.execute(
        database.db,
      );
      const later = await service(() => new Date(start + 60 * MINUTE)).processEvaluationBatch({
        batchSize: 50,
      });
      expect(later.failed).toBeGreaterThanOrEqual(1);
      expect((await jobsOf(f.attemptId))[0]).toMatchObject({ status: 'FAILED', attempts: 2 });
      expect(audited.some((event) => event.action === 'exam-evaluation.job.failed')).toBe(true);
      // The student is not failed: there is no evaluation and no result at all.
      expect(await evaluationsOf(f.attemptId)).toEqual([]);
      expect(await resultRow(f.attemptId)).toBeUndefined();
      // Dead-lettered: the student sees "not published", never a fail.
      expectNotPublished(await resultOf(f));
      // The admin sees it and can queue it again.
      const status = data<{
        failedJobs: { attemptId: string; errorCode: string }[];
        blockers: string[];
      }>(await call('portal', 'GET', `${ADMIN_BASE}/${f.examId}/evaluation`));
      expect(status.failedJobs.map((job) => job.attemptId)).toContain(f.attemptId);
      expect(status.blockers.some((text) => text.includes('failed'))).toBe(true);
    } finally {
      await sql`drop trigger if exists trg_fail_eval_${sql.raw(run)} on exam_evaluations`.execute(
        database.db,
      );
      await sql`drop function if exists fail_eval_${sql.raw(run)}()`.execute(database.db);
    }
    expect(
      data<{ retried: number }>(
        await call('portal', 'POST', `${ADMIN_BASE}/${f.examId}/evaluation/retry-failed`),
      ).retried,
    ).toBe(1);
    await drain();
    expect((await jobsOf(f.attemptId))[0]).toMatchObject({ status: 'COMPLETED' });
    expect(await evaluationsOf(f.attemptId)).toHaveLength(1);
  });

  it('reclaims a job whose worker vanished and does not let that worker finish it later', async () => {
    const exam = await createExam();
    const f = await submitted(exam, ['right', 'blank', 'blank', 'blank']);
    await sql`
      update exam_evaluation_jobs
      set status = 'PROCESSING', locked_by = 'ghost', locked_at = now() - interval '1 hour', attempts = 1
      where attempt_id = ${f.attemptId}`.execute(database.db);
    expect((await service().processExpiredEvaluationJobs()).reclaimed).toBeGreaterThanOrEqual(1);
    expect((await jobsOf(f.attemptId))[0]).toMatchObject({
      status: 'RETRYING',
      last_error_code: 'WORKER_TIMEOUT',
    });
    const [job] = await jobsOf(f.attemptId);
    const lost = await withTransaction(database.db, (trx) =>
      service().evaluateJob(
        trx,
        {
          id: job?.id ?? '',
          organization_id: orgA,
          attempt_id: f.attemptId,
          exam_id: f.examId,
          answer_key_version: 1,
          kind: 'INITIAL',
          status: 'PROCESSING',
          attempts: 1,
          max_attempts: 5,
          re_evaluation_id: null,
        },
        'ghost',
        new Date(),
      ),
    );
    expect(lost.outcome).toBe('LOST');
    await drain();
    expect(await evaluationsOf(f.attemptId)).toHaveLength(1);
  });

  // --- ranking ------------------------------------------------------------------------------------

  it('ranks overall, by category and by school, with shared ranks for ties and a percentile', async () => {
    const schools = await Promise.all(
      ['One', 'Two'].map(
        async (name) =>
          (
            await database.db
              .insertInto('schools')
              .values({ organization_id: orgA, name: `Ranking school ${name} ${run}` })
              .returning('id')
              .executeTakeFirstOrThrow()
          ).id,
      ),
    );
    const exam = await createExam({ questionCount: 5, scoringConfig: { tieBreakers: [] } });
    const spec: [number, string, number][] = [
      [5, category, 0],
      [4, category, 1],
      [4, categoryTwo, 0],
      [3, category, 0],
      [3, categoryTwo, 1],
      [1, categoryTwo, 1],
    ];
    const attempts: Fixture[] = [];
    for (const [right, cat, schoolIndex] of spec) {
      const pattern: Pattern[] = Array.from({ length: 5 }, (_, index) =>
        index < right ? 'right' : 'blank',
      );
      const f = await submitted(exam, pattern);
      await sql`update student_profiles
        set category_id = ${cat}, school_id = ${schools[schoolIndex] ?? null}, school_name_other = null
        where user_id = ${f.studentId}`.execute(database.db);
      attempts.push(f);
    }
    await drain();
    expect(await service().calculateExamRankings(exam.examId)).toEqual({
      status: 'COMPLETED',
      population: 6,
    });
    const ranks = await Promise.all(attempts.map((f) => rankingOf(f.attemptId)));
    expect(ranks.map((row) => row?.overall_rank)).toEqual([1, 2, 2, 4, 4, 6]);
    expect(ranks.every((row) => row?.overall_total === 6)).toBe(true);
    expect(ranks.map((row) => Number(row?.percentile))).toEqual([100, 83.33, 83.33, 50, 50, 16.67]);
    // Category one: scores 5, 4, 3. Category two: 4, 3, 1.
    expect(ranks.map((row) => [row?.category_rank, row?.category_total])).toEqual([
      [1, 3],
      [2, 3],
      [1, 3],
      [3, 3],
      [2, 3],
      [3, 3],
    ]);
    // School one holds attempts 0, 2, 3 (5, 4, 3); school two holds 1, 4, 5 (4, 3, 1).
    expect(ranks.map((row) => [row?.school_rank, row?.school_total])).toEqual([
      [1, 3],
      [1, 3],
      [2, 3],
      [3, 3],
      [2, 3],
      [3, 3],
    ]);
    // The result row students and reports read carries the overall rank and percentile.
    expect(await resultRow(attempts[3]?.attemptId ?? '')).toMatchObject({
      rank: 4,
      percentile: '50.00',
    });
  });

  it('breaks ties with the template tie-breakers', async () => {
    const exam = await createExam({
      questionCount: 4,
      negative: 0,
      scoringConfig: { tieBreakers: ['EARLIER_SUBMISSION'] },
    });
    const first = await submitted(exam, ['right', 'right', 'blank', 'blank']);
    const second = await submitted(exam, ['right', 'right', 'blank', 'blank']);
    await sql`update exam_attempts set submitted_at = now() - interval '5 minutes' where id = ${second.attemptId}`.execute(
      database.db,
    );
    await drain();
    await service().calculateExamRankings(exam.examId);
    expect((await rankingOf(second.attemptId))?.overall_rank).toBe(1);
    expect((await rankingOf(first.attemptId))?.overall_rank).toBe(2);
  });

  it('decides rank-based qualification only once the ranking exists', async () => {
    const exam = await createExam({
      questionCount: 4,
      passPercentage: 25,
      progression: { type: 'RANK', value: 2 },
    });
    const top = await submitted(exam, ['right', 'right', 'right', 'right']);
    const middle = await submitted(exam, ['right', 'right', 'right', 'blank']);
    const third = await submitted(exam, ['right', 'right', 'blank', 'blank']);
    const failed = await submitted(exam, ['blank', 'blank', 'blank', 'blank']);
    await drain();
    for (const f of [top, middle, third]) {
      expect((await evaluationsOf(f.attemptId))[0]).toMatchObject({
        result: 'PASS',
        qualification_status: 'PENDING_RANKING',
        next_level_code: null,
      });
    }
    expect((await evaluationsOf(failed.attemptId))[0]?.qualification_status).toBe('NOT_QUALIFIED');
    await service().calculateExamRankings(exam.examId);
    const after = await Promise.all(
      [top, middle, third, failed].map(async (f) => (await evaluationsOf(f.attemptId))[0]),
    );
    expect(after.map((row) => [row?.qualification_status, row?.next_level_code])).toEqual([
      ['QUALIFIED', 'Level 2'],
      ['QUALIFIED', 'Level 2'],
      ['NOT_QUALIFIED', null],
      ['NOT_QUALIFIED', null],
    ]);
  });

  it('waits for unfinished evaluations before ranking, then ranks automatically once', async () => {
    await drain();
    const exam = await createExam();
    const a = await submitted(exam, ['right', 'right', 'blank', 'blank']);
    const b = await submitted(exam, ['right', 'blank', 'blank', 'blank']);
    // Only A is evaluated: claim one job by hand through a tiny batch for the exam's oldest job.
    await sql`update exam_evaluation_jobs set run_after = now() + interval '1 hour' where attempt_id = ${b.attemptId}`.execute(
      database.db,
    );
    await drain();
    expect(await evaluationsOf(a.attemptId)).toHaveLength(1);
    expect(await evaluationsOf(b.attemptId)).toHaveLength(0);

    expect(await service().calculateExamRankings(exam.examId)).toEqual({
      status: 'WAITING',
      population: 0,
    });
    const blocked = await call(
      'portal',
      'POST',
      `${ADMIN_BASE}/${exam.examId}/evaluation/rankings`,
    );
    expect(blocked.statusCode).toBe(409);
    expect(errorOf(blocked).code).toBe('EVALUATION_IN_PROGRESS');
    await service().processPendingRankings({ debounceMs: 0, max: 500 });
    expect(await rankingOf(a.attemptId)).toBeUndefined();

    await sql`update exam_evaluation_jobs set run_after = now() where attempt_id = ${b.attemptId}`.execute(
      database.db,
    );
    await drain();
    await service().processPendingRankings({ debounceMs: 0, max: 500 });
    expect(await rankingOf(a.attemptId)).toMatchObject({ overall_rank: 1, overall_total: 2 });
    expect(await rankingOf(b.attemptId)).toMatchObject({ overall_rank: 2 });
    const runs = await sql<{ triggered_by: string; status: string }>`
      select triggered_by, status from exam_ranking_runs where exam_id = ${exam.examId}`.execute(
      database.db,
    );
    expect(runs.rows).toEqual([{ triggered_by: 'SYSTEM', status: 'COMPLETED' }]);
    // Nothing changed since: another sweep does not rank again.
    await service().processPendingRankings({ debounceMs: 0, max: 500 });
    expect(
      (
        await sql`select 1 from exam_ranking_runs where exam_id = ${exam.examId}`.execute(
          database.db,
        )
      ).rows,
    ).toHaveLength(1);
  });

  // --- publication and the student's result -----------------------------------------------------------

  it('publishes only when everything is evaluated and ranked, and shows no marks before that', async () => {
    await drain();
    const exam = await createExam({ questionCount: 4, sectionTwoFrom: 3, marks: 2 });
    const a = await submitted(exam, ['right', 'right', 'right', 'blank']);
    const b = await submitted(exam, ['right', 'wrong', 'blank', 'blank']);

    // Queued: blocked, and the student sees only a waiting message.
    const queued = data<{
      readyToPublish: boolean;
      blockers: string[];
      evaluation: { queued: number };
    }>(await call('portal', 'GET', `${ADMIN_BASE}/${exam.examId}/evaluation`));
    expect(queued.readyToPublish).toBe(false);
    expect(queued.evaluation.queued).toBe(2);
    expect(queued.blockers.join(' ')).toMatch(/in progress/);
    const refused = await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
      confirm: true,
    });
    expect(refused.statusCode).toBe(409);
    // Publication moved to result-review (docs/result-review-api.md): same blockers, new code.
    expect(errorOf(refused).code).toBe('PUBLISH_VALIDATION_FAILED');
    expect(errorOf(refused).details?.length).toBeGreaterThan(0);

    // Evaluated but not ranked: still blocked; the student still sees no marks.
    await drain();
    const evaluated = data<{ readyToPublish: boolean; blockers: string[] }>(
      await call('portal', 'GET', `${ADMIN_BASE}/${exam.examId}/evaluation`),
    );
    expect(evaluated.readyToPublish).toBe(false);
    expect(evaluated.blockers.join(' ')).toMatch(/rankings/);
    expectNotPublished(await resultOf(a));
    for (const suffix of ['sections', 'download']) {
      expectNotPublished(
        await call(a.who, 'GET', `${STUDENT_BASE}/${a.attemptId}/result/${suffix}`),
      );
    }
    expect(
      (
        await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
          confirm: true,
        })
      ).statusCode,
    ).toBe(409);

    // Ranking via the admin endpoint (queued) and the worker sweep.
    const queuedRun = data<{ status: string }>(
      await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/evaluation/rankings`),
      202,
    );
    expect(queuedRun.status).toBe('QUEUED');
    await service().processPendingRankings({ debounceMs: 0, max: 500 });
    const ready = data<{
      readyToPublish: boolean;
      blockers: string[];
      ranking: { status: string; population: number } | null;
      pendingPublication: number;
    }>(await call('portal', 'GET', `${ADMIN_BASE}/${exam.examId}/evaluation`));
    expect(ready).toMatchObject({ readyToPublish: true, blockers: [], pendingPublication: 2 });
    expect(ready.ranking).toMatchObject({ status: 'COMPLETED', population: 2 });

    // Authorization: school admins and students cannot publish, other organizations see a 404.
    for (const who of ['schoolAdmin', a.who]) {
      expect(
        (await call(who, 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, { confirm: true }))
          .statusCode,
      ).toBe(403);
    }
    expect(
      (
        await call('portalOther', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
          confirm: true,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await call('portalOther', 'GET', `${ADMIN_BASE}/${exam.examId}/evaluation`)).statusCode,
    ).toBe(404);
    expect(
      (await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {})).statusCode,
    ).toBe(400);

    const published = data<{ published: number }>(
      await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
        confirm: true,
      }),
    );
    expect(published.published).toBe(2);
    expect((await resultRow(a.attemptId))?.status).toBe('PUBLISHED');
    expect(
      data<{ published: number }>(
        await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
          confirm: true,
        }),
      ).published,
    ).toBe(0);

    interface View {
      attemptId: string;
      exam: { examId: string; name: string; level: string; levelName: string; examCycle: null };
      student: { name: string; rollNumber: null };
      result: Record<string, unknown>;
      sections: Record<string, unknown>[];
      qualification: {
        status: string;
        nextLevel: string | null;
        actions: Record<string, boolean>;
        nextSteps: string[];
      };
      download: { available: boolean };
    }
    const result = data<View>(await resultOf(a));
    expect(result.exam).toMatchObject({
      examId: exam.examId,
      level: 'LEVEL_1',
      examCycle: null,
    });
    expect(result.exam.name.length).toBeGreaterThan(0);
    expect(result.student).toEqual({
      name: expect.stringMatching(/^Evaluation Student/) as string,
      rollNumber: null,
    });
    expect(result.result).toMatchObject({
      totalMarks: 8,
      marksObtained: 6,
      percentage: 75,
      percentile: 100,
      overallRank: 1,
      categoryRank: 1,
      schoolRank: null,
      totals: { overall: 2, category: 2, school: null },
      outcome: 'PASS',
      status: 'QUALIFIED',
      evaluationVersion: 1,
    });
    expect(typeof result.result['publishedAt']).toBe('string');
    expect(result.qualification).toMatchObject({
      status: 'QUALIFIED',
      nextLevel: 'LEVEL_2',
      actions: { viewNextLevel: true, improvementPlan: false, registerReattempt: false },
    });
    expect(result.qualification.nextSteps.length).toBeGreaterThan(0);
    expect(result.download).toEqual({ available: true });
    // Sections with the anonymous comparison: a = (4, 2), b = (2, 0) -> average (3, 1), top (4, 2).
    expect(result.sections).toEqual([
      {
        sectionId: 'section-1',
        name: expect.any(String) as string,
        maxMarks: 4,
        marksObtained: 4,
        percentage: 100,
        correctCount: 2,
        incorrectCount: 0,
        unansweredCount: 0,
        averageScore: 3,
        topperScore: 4,
        differenceFromAverage: 1,
        differenceFromTopper: 0,
      },
      {
        sectionId: 'section-2',
        name: expect.any(String) as string,
        maxMarks: 4,
        marksObtained: 2,
        percentage: 50,
        correctCount: 1,
        incorrectCount: 0,
        unansweredCount: 1,
        averageScore: 1,
        topperScore: 2,
        differenceFromAverage: 1,
        differenceFromTopper: 0,
      },
    ]);
    // Never the answers, never another student: no key, option, per-question or identity field.
    const raw = JSON.stringify(result);
    expect(raw).not.toMatch(/optionId|questionId|answerKey|isCorrect|studentId|evaluationId/);
    expect(raw).not.toContain(b.studentId);
    expect(raw).not.toContain(b.attemptId);

    const other = data<View>(await resultOf(b));
    expect(other.result).toMatchObject({
      overallRank: 2,
      outcome: 'FAIL',
      status: 'NOT_QUALIFIED',
    });
    expect(other.qualification).toMatchObject({
      status: 'NOT_QUALIFIED',
      nextLevel: null,
      actions: { viewNextLevel: false, improvementPlan: true },
    });
    expect(other.sections.map((section) => section['differenceFromAverage'])).toEqual([-1, -1]);
    expect(other.sections.map((section) => section['differenceFromTopper'])).toEqual([-2, -2]);

    // The lazy section endpoint answers the same sections.
    expect(
      data<{ attemptId: string; sections: unknown[] }>(
        await call(a.who, 'GET', `${STUDENT_BASE}/${a.attemptId}/result/sections`),
      ),
    ).toEqual({ attemptId: a.attemptId, sections: result.sections });

    // The official PDF, only the owner's, and not when the organization turned downloads off.
    const pdf = await call(a.who, 'GET', `${STUDENT_BASE}/${a.attemptId}/result/download`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^attachment; filename="result-.*\.pdf"$/);
    expect(pdf.headers['cache-control']).toBe('private, no-store');
    expect(pdf.rawBody.subarray(0, 5).toString()).toBe('%PDF-');
    expect(
      (await call(b.who, 'GET', `${STUDENT_BASE}/${a.attemptId}/result/download`)).statusCode,
    ).toBe(404);
    await sql`insert into system_settings (scope, organization_id, key, value)
      values ('ORGANIZATION', ${orgA}, 'results.student-download', 'false'::jsonb)`.execute(
      database.db,
    );
    try {
      expect(data<View>(await resultOf(a)).download).toEqual({ available: false });
      const refusedDownload = await call(
        a.who,
        'GET',
        `${STUDENT_BASE}/${a.attemptId}/result/download`,
      );
      expect(refusedDownload.statusCode).toBe(409);
      expect(errorOf(refusedDownload).code).toBe('RESULT_DOWNLOAD_UNAVAILABLE');
    } finally {
      await sql`delete from system_settings where organization_id = ${orgA}
        and key = 'results.student-download'`.execute(database.db);
    }
  });

  it('answers the student result only for the own, finished attempt', async () => {
    const exam = await createExam();
    const running = await attempt(exam, ['right']);
    const other = await attempt(exam, ['right']);
    const runningResponse = await resultOf(running);
    expect(runningResponse.statusCode).toBe(409);
    expect(errorOf(runningResponse).code).toBe('ATTEMPT_NOT_ACTIVE');
    data(await submit(running));
    expect((await resultOf(running, other.who)).statusCode).toBe(404);
    expect((await resultOf(running, 'portal')).statusCode).toBe(403);
    expect(
      (await call(null, 'GET', `${STUDENT_BASE}/${running.attemptId}/result`)).statusCode,
    ).toBe(401);
    expect(
      (await call(running.who, 'GET', `${STUDENT_BASE}/${randomUUID()}/result`)).statusCode,
    ).toBe(404);
    await sql`update exam_evaluation_jobs set status = 'PROCESSING', locked_by = 'x', locked_at = now()
      where attempt_id = ${running.attemptId}`.execute(database.db);
    expectNotPublished(await resultOf(running));
    // The section and download routes check ownership the same way.
    for (const suffix of ['sections', 'download']) {
      const path = `${STUDENT_BASE}/${running.attemptId}/result/${suffix}`;
      expect((await call(other.who, 'GET', path)).statusCode).toBe(404);
      expect((await call('portal', 'GET', path)).statusCode).toBe(403);
      expect((await call(null, 'GET', path)).statusCode).toBe(401);
    }
  });

  // --- re-evaluation ------------------------------------------------------------------------------------

  it('re-evaluates after an answer key correction: new versions, history, audit, authorization', async () => {
    await drain();
    const exam = await createExam({ questionCount: 4, marks: 2, passPercentage: 50 });
    const attempts = [
      await submitted(exam, ['right', 'right', 'blank', 'blank']),
      await submitted(exam, ['wrong', 'right', 'blank', 'blank']),
      await submitted(exam, ['right', 'right', 'right', 'blank']),
    ];
    await drain();
    await service().calculateExamRankings(exam.examId);
    data(
      await call('portal', 'POST', `${ADMIN_BASE}/${exam.examId}/results/publish`, {
        confirm: true,
      }),
    );
    const before = await Promise.all(
      attempts.map(async (f) => (await evaluationsOf(f.attemptId))[0]),
    );
    expect(before.map((row) => [row?.score, row?.result])).toEqual([
      ['4.00', 'PASS'],
      ['2.00', 'FAIL'],
      ['6.00', 'PASS'],
    ]);

    // The key of question 1 was wrong: the other option is the correct one.
    const first = exam.questions[0];
    await sql`update question_options set is_correct = (id = ${first?.wrongOptionId ?? ''})
      where question_id = ${first?.id ?? ''}`.execute(database.db);

    const body = {
      answerKeyVersion: 2,
      reason: 'Corrected the answer for question 1',
      scope: 'ALL_ATTEMPTS',
    };
    const url = `${ADMIN_BASE}/${exam.examId}/re-evaluate`;
    expect(errorOf(await call('portal', 'POST', url, { ...body, answerKeyVersion: 3 })).code).toBe(
      'ANSWER_KEY_VERSION_CONFLICT',
    );
    expect(
      errorOf(await call('portal', 'POST', url, { ...body, answerKeyVersion: 1 })).code,
    ).toMatch(/VALIDATION_FAILED/);
    expect((await call('schoolAdmin', 'POST', url, body)).statusCode).toBe(403);
    expect((await call(attempts[0]?.who ?? '', 'POST', url, body)).statusCode).toBe(403);
    expect((await call('portalOther', 'POST', url, body)).statusCode).toBe(404);
    expect((await call('portal', 'POST', url, { ...body, reason: 'no' })).statusCode).toBe(400);
    expect(
      (await call('portal', 'POST', url, { ...body, scope: 'AFFECTED_QUESTIONS' })).statusCode,
    ).toBe(400);
    expect((await call('portal', 'POST', url, { ...body, extra: true })).statusCode).toBe(400);

    const queued = data<{
      reEvaluationJobId: string;
      attemptsQueued: number;
      answerKeyVersion: number;
      status: string;
    }>(await call('portal', 'POST', url, body), 202);
    expect(queued).toMatchObject({ attemptsQueued: 3, answerKeyVersion: 2, status: 'QUEUED' });
    // One re-evaluation at a time.
    const again = await call('portal', 'POST', url, { ...body, answerKeyVersion: 3 });
    expect(again.statusCode).toBe(409);
    expect(errorOf(again).code).toBe('RE_EVALUATION_IN_PROGRESS');
    expect(await jobsOf(attempts[0]?.attemptId ?? '')).toMatchObject([
      { status: 'COMPLETED', answer_key_version: 1 },
      { status: 'QUEUED', kind: 'RE_EVALUATION', priority: 200, answer_key_version: 2 },
    ]);

    await drain();
    const evaluations = await Promise.all(attempts.map((f) => evaluationsOf(f.attemptId)));
    for (const list of evaluations) {
      expect(list).toHaveLength(2);
      expect(list[0]).toMatchObject({
        evaluation_version: 1,
        is_active: false,
        answer_key_version: 1,
      });
      expect(list[1]).toMatchObject({
        evaluation_version: 2,
        is_active: true,
        answer_key_version: 2,
      });
    }
    // Question 1 now scores the other way round: right answers earn 0 (or lose nothing), wrong ones earn 2.
    expect(evaluations.map((list) => [list[0]?.score, list[1]?.score])).toEqual([
      ['4.00', '2.00'],
      ['2.00', '4.00'],
      ['6.00', '4.00'],
    ]);
    expect(evaluations.map((list) => list[1]?.result)).toEqual(['FAIL', 'PASS', 'PASS']);
    // The old evaluation stays exactly as it was, with its questions.
    expect(evaluations[0]?.[0]).toMatchObject({ score: '4.00', result: 'PASS' });
    expect(
      (
        await sql`select 1 from exam_evaluation_questions where evaluation_id = ${evaluations[0]?.[0]?.id ?? ''}`.execute(
          database.db,
        )
      ).rows,
    ).toHaveLength(4);

    const audit = await sql<{
      old_evaluation_version: number;
      new_evaluation_version: number;
      old_score: string;
      new_score: string;
      old_result: string;
      new_result: string;
      reason: string;
      performed_by: string;
      answer_key_version: number;
      re_evaluation_id: string;
    }>`select * from exam_evaluation_audit where attempt_id = ${attempts[0]?.attemptId ?? ''}`.execute(
      database.db,
    );
    expect(audit.rows).toMatchObject([
      {
        old_evaluation_version: 1,
        new_evaluation_version: 2,
        old_score: '4.00',
        new_score: '2.00',
        old_result: 'PASS',
        new_result: 'FAIL',
        reason: 'Corrected the answer for question 1',
        performed_by: principals.get('portal')?.userId,
        answer_key_version: 2,
        re_evaluation_id: queued.reEvaluationJobId,
      },
    ]);
    // The audit trail cannot be edited or removed, not even by the application's own role.
    await expect(
      sql`update exam_evaluation_audit set new_score = 0 where attempt_id = ${attempts[0]?.attemptId ?? ''}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql`delete from exam_evaluation_audit where attempt_id = ${attempts[0]?.attemptId ?? ''}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/append-only/);

    // The published result now shows the corrected version; its status stays PUBLISHED.
    expect(await resultRow(attempts[0]?.attemptId ?? '')).toMatchObject({
      marks_obtained: '2.00',
      outcome: 'FAIL',
      status: 'PUBLISHED',
    });
    expect(
      data<{ result: { evaluationVersion: number; outcome: string } }>(
        await resultOf(attempts[0] as Fixture),
      ).result,
    ).toMatchObject({
      evaluationVersion: 2,
      outcome: 'FAIL',
    });
    const status = data<{
      answerKeyVersion: number;
      reEvaluations: { status: string; completedCount: number; attemptsQueued: number }[];
    }>(await call('portal', 'GET', `${ADMIN_BASE}/${exam.examId}/evaluation`));
    expect(status.answerKeyVersion).toBe(2);
    expect(status.reEvaluations[0]).toMatchObject({
      status: 'COMPLETED',
      completedCount: 3,
      attemptsQueued: 3,
    });

    // Ranks are recomputed after the re-evaluation.
    await service().processPendingRankings({ debounceMs: 0, max: 500 });
    expect(await rankingOf(attempts[1]?.attemptId ?? '')).toMatchObject({ overall_rank: 1 });
    expect(await rankingOf(attempts[0]?.attemptId ?? '')).toMatchObject({ overall_rank: 3 });
    expect(
      (
        await sql`select 1 from exam_ranking_runs where exam_id = ${exam.examId} and status = 'COMPLETED'`.execute(
          database.db,
        )
      ).rows.length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('limits a re-evaluation to the attempts that contain the corrected questions', async () => {
    const exam = await createExam({ questionCount: 3 });
    const a = await submitted(exam, ['right', 'right', 'right']);
    const b = await submitted(exam, ['right', 'right', 'right']);
    // The second attempt was composed without question 3.
    await sql`delete from exam_attempt_questions where attempt_id = ${b.attemptId} and position = 3`.execute(
      database.db,
    );
    await drain();
    const url = `${ADMIN_BASE}/${exam.examId}/re-evaluate`;
    const queued = data<{ attemptsQueued: number }>(
      await call('portal', 'POST', url, {
        answerKeyVersion: 2,
        reason: 'Only question 3 changed',
        scope: 'AFFECTED_QUESTIONS',
        questionIds: [exam.questions[2]?.id],
      }),
      202,
    );
    expect(queued.attemptsQueued).toBe(1);
    expect(await jobsOf(a.attemptId)).toHaveLength(2);
    expect(await jobsOf(b.attemptId)).toHaveLength(1);
    await drain();
    expect(await evaluationsOf(a.attemptId)).toHaveLength(2);
    expect(await evaluationsOf(b.attemptId)).toHaveLength(1);
    // Questions nobody answered: nothing to do, and it says so.
    const none = data<{ attemptsQueued: number; status: string }>(
      await call('portal', 'POST', url, {
        answerKeyVersion: 3,
        reason: 'A question that is in no attempt',
        scope: 'AFFECTED_QUESTIONS',
        questionIds: [randomUUID()],
      }),
      202,
    );
    expect(none).toMatchObject({ attemptsQueued: 0, status: 'COMPLETED' });
  });

  it('does not touch running attempts and evaluates nothing before submission', async () => {
    const exam = await createExam();
    const f = await attempt(exam, ['right']);
    expect(await drain()).toBeGreaterThanOrEqual(0);
    expect(await evaluationsOf(f.attemptId)).toEqual([]);
    // A job for a running attempt (forced in by hand) is cancelled, not evaluated.
    await sql`insert into exam_evaluation_jobs (organization_id, attempt_id, exam_id, answer_key_version)
      values (${orgA}, ${f.attemptId}, ${f.examId}, 1)`.execute(database.db);
    await drain();
    expect((await jobsOf(f.attemptId))[0]?.status).toBe('CANCELLED');
    expect(await evaluationsOf(f.attemptId)).toEqual([]);
  });

  // --- scale --------------------------------------------------------------------------------------------

  it('evaluates 1000+ submissions that arrive together with four parallel workers', async () => {
    await drain();
    const total = 1_200;
    const exam = await createExam({ questionCount: 5, scoringConfig: { tieBreakers: [] } });
    const users: Record<string, unknown>[] = [];
    const profiles: Record<string, unknown>[] = [];
    const registrations: Record<string, unknown>[] = [];
    const attempts: Record<string, unknown>[] = [];
    const snapshot: Record<string, unknown>[] = [];
    const answers: Record<string, unknown>[] = [];
    const jobs: Record<string, unknown>[] = [];
    const rightCount: number[] = [];
    for (let index = 0; index < total; index += 1) {
      const userId = randomUUID();
      const registrationId = randomUUID();
      const attemptId = randomUUID();
      const label = String(index).padStart(5, '0');
      users.push({
        id: userId,
        organization_id: orgA,
        school_id: null,
        email: `scale.${run}.${label}@example.com`,
        mobile: `+918${run}${label}`.slice(0, 15),
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      });
      profiles.push({
        user_id: userId,
        organization_id: orgA,
        school_id: null,
        school_name_other: 'Scale School',
        full_name: `Scale Student ${label}`,
        date_of_birth: '2015-05-01',
        age_at_registration: 11,
        grade: 5,
        gender: 'FEMALE',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: index % 2 === 0 ? category : categoryTwo,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      });
      registrations.push({
        id: registrationId,
        organization_id: orgA,
        exam_id: exam.examId,
        student_id: userId,
        status: 'CONFIRMED',
        confirmed_at: new Date(),
      });
      attempts.push({
        id: attemptId,
        organization_id: orgA,
        exam_id: exam.examId,
        student_id: userId,
        registration_id: registrationId,
        attempt_number: 1,
        status: 'SUBMITTED',
        started_at: new Date(Date.now() - 20 * MINUTE),
        expires_at: new Date(Date.now() + 20 * MINUTE),
        submitted_at: new Date(Date.now() - MINUTE),
        submission_type: 'MANUAL',
      });
      const right = index % 6;
      rightCount.push(right);
      exam.questions.forEach((question, position) => {
        snapshot.push({
          attempt_id: attemptId,
          question_id: question.id,
          position: position + 1,
          section_position: 1,
          section_name: 'Section 1',
          marks: 1,
          negative_marks: 0,
        });
        if (position < right) {
          answers.push({
            attempt_id: attemptId,
            question_id: question.id,
            selected_option_ids: sql`ARRAY[${question.correctOptionId}]::uuid[]`,
            answered_at: new Date(),
          });
        }
      });
      jobs.push({
        organization_id: orgA,
        attempt_id: attemptId,
        exam_id: exam.examId,
        answer_key_version: 1,
      });
    }
    const insertAll = async (table: string, rows: Record<string, unknown>[], size = 400) => {
      for (let offset = 0; offset < rows.length; offset += size) {
        await database.db
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- bulk fixture insert
          .insertInto(table as any)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument -- bulk fixture insert
          .values(rows.slice(offset, offset + size) as any)
          .execute();
      }
    };
    await insertAll('users', users);
    await insertAll('student_profiles', profiles);
    await insertAll('exam_registrations', registrations);
    await insertAll('exam_attempts', attempts);
    await insertAll('exam_attempt_questions', snapshot);
    await insertAll('attempt_answers', answers);
    await insertAll('exam_evaluation_jobs', jobs);

    const started = Date.now();
    const claimedByWorker = await Promise.all(
      ['scale-1', 'scale-2', 'scale-3', 'scale-4'].map(async (workerId) => {
        let claimed = 0;
        for (;;) {
          const batch = await service().processEvaluationBatch({
            batchSize: 25,
            concurrency: 4,
            workerId,
          });
          claimed += batch.claimed;
          if (batch.claimed === 0) return claimed;
        }
      }),
    );
    const elapsed = Date.now() - started;
    expect(claimedByWorker.reduce((sum, value) => sum + value, 0)).toBeGreaterThanOrEqual(total);
    expect(claimedByWorker.filter((value) => value > 0).length).toBeGreaterThan(1);

    const summary = await sql<{
      evaluations: string;
      active: string;
      attempts: string;
      jobs_done: string;
      failed: string;
    }>`
        select (select count(*) from exam_evaluations where exam_id = ${exam.examId}) as evaluations,
               (select count(*) from exam_evaluations where exam_id = ${exam.examId} and is_active) as active,
               (select count(distinct attempt_id) from exam_evaluations where exam_id = ${exam.examId}) as attempts,
               (select count(*) from exam_evaluation_jobs where exam_id = ${exam.examId} and status = 'COMPLETED') as jobs_done,
               (select count(*) from exam_evaluation_jobs where exam_id = ${exam.examId} and status in ('FAILED', 'RETRYING')) as failed`.execute(
      database.db,
    );
    expect(summary.rows[0]).toEqual({
      evaluations: String(total),
      active: String(total),
      attempts: String(total),
      jobs_done: String(total),
      failed: '0',
    });
    const results = await sql<{
      total: string;
    }>`select count(*) as total from results where exam_id = ${exam.examId}`.execute(database.db);
    expect(Number(results.rows[0]?.total)).toBe(total);

    // Ranking: 1200 students, scores 0..5 in six equal groups of 200.
    expect(await service().calculateExamRankings(exam.examId)).toEqual({
      status: 'COMPLETED',
      population: total,
    });
    const distribution = await sql<{ score: string; best: number; worst: number; people: string }>`
        select e.score, min(r.overall_rank) as best, max(r.overall_rank) as worst, count(*) as people
        from exam_rankings r join exam_evaluations e on e.id = r.evaluation_id
        where r.exam_id = ${exam.examId} group by e.score order by e.score desc`.execute(
      database.db,
    );
    expect(distribution.rows.map((row) => [row.score, row.best, row.worst, row.people])).toEqual([
      ['5.00', 1, 1, '200'],
      ['4.00', 201, 201, '200'],
      ['3.00', 401, 401, '200'],
      ['2.00', 601, 601, '200'],
      ['1.00', 801, 801, '200'],
      ['0.00', 1001, 1001, '200'],
    ]);
    const percentiles = await sql<{ score: string; percentile: string }>`
        select distinct e.score, r.percentile from exam_rankings r
        join exam_evaluations e on e.id = r.evaluation_id where r.exam_id = ${exam.examId}
        order by e.score desc`.execute(database.db);
    expect(percentiles.rows.map((row) => Number(row.percentile))).toEqual([
      100, 83.33, 66.67, 50, 33.33, 16.67,
    ]);
    const categoryRanks = await sql<{ total: string }>`
        select max(category_total) as total from exam_rankings where exam_id = ${exam.examId}`.execute(
      database.db,
    );
    expect(Number(categoryRanks.rows[0]?.total)).toBe(total / 2);
    // 1200 evaluations plus the ranking with four workers: seconds, not minutes.
    expect(elapsed).toBeLessThan(90_000);
  }, 240_000);
});

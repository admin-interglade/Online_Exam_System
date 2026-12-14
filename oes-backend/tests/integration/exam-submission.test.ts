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
  finalizeExamAttempt,
  processExpiredExamAttempts,
} from '../../src/modules/exam-runner/exam-submission.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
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
 * Exam submission (docs/exam-submission-api.md) against PostgreSQL: the single finalization
 * flow for manual, timeout and proctor-forced submissions, exactly-once under races, idempotency
 * keys, the expiry worker, the proctoring policy, the receipt and the receipt email. Set
 * TEST_DATABASE_URL to enable. Students carry no tenant, like real sessions.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const BASE = '/api/v1/student/exam-attempts';
const PROCTOR = '/api/v1/proctor/exam-attempts';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: { field: string; issue: string }[];
  };
}
interface Fixture {
  who: string;
  examId: string;
  attemptId: string;
  studentId: string;
  questions: SeededQuestion[];
}
interface Submitted {
  attemptId: string;
  submissionId: string;
  status: string;
  submissionType: string;
  submittedAt: string;
  receiptNumber: string;
  autoSubmitted: boolean;
  answeredCount: number;
  unansweredCount: number;
  markedForReviewCount: number;
}
interface Forced {
  attemptId: string;
  submissionId: string;
  status: string;
  submissionType: string;
  submittedAt: string;
  alreadySubmitted: boolean;
}

describe.skipIf(!url)('exam submission (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const workerAudit: string[] = [];
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome?: string; metadata?: Record<string, unknown> }[];
  let sequence = 0;
  let category: string;
  let level: string;

  const workerAuditor: Auditor = {
    record: (input: AuditInput) => {
      workerAudit.push(input.action);
      return Promise.resolve({} as never);
    },
  };
  const workerDeps = () => ({
    db: database.db,
    audit: workerAuditor,
    timeZone: 'Asia/Kolkata',
  });

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, organizationId = orgA): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `es.${run}.${n}@example.com`,
        mobile: `+916${run}${n}`,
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
          full_name: `Submission Student ${n}`,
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

  async function templateVersion(passPercentage: number | null = null): Promise<string> {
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
        name: `Submission template ${run}`,
        category_id: category,
        exam_level_id: level,
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: 'FREE',
        negative_marking_enabled: false,
        negative_marks: null,
        overall_pass_percentage: passPercentage,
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
    await sql`
      insert into exam_template_sections
        (version_id, position, name, question_count, topics, marks_per_question)
      values (${version.id}, 1, 'Section 1', 1, '[]'::jsonb, 1)
    `.execute(database.db);
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    return version.id;
  }

  async function createExam(): Promise<string> {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `ES-${run}-${String(sequence)}`,
        title: `Submission exam ${String(sequence)}`,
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
        template_version_id: await templateVersion(),
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const choice = () =>
    createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category });

  /** A running attempt of a fresh student with `count` questions in one section. */
  async function attempt(
    options: {
      count?: number;
      policy?: Record<string, unknown> | null;
      expiresInMinutes?: number;
      student?: { who: string; principal: Principal };
    } = {},
  ): Promise<Fixture> {
    const principal = options.student?.principal ?? (await createUser(ROLES.STUDENT));
    const who = options.student?.who ?? `student-${String(principals.size)}`;
    principals.set(who, principal);
    const examId = await createExam();
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${principal.userId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, proctoring_policy)
      values (${orgA}, ${examId}, ${principal.userId}, ${registration.rows[0]?.id ?? ''}, 1,
        'IN_PROGRESS', ${new Date(Date.now() - 5 * MINUTE)},
        ${new Date(Date.now() + (options.expiresInMinutes ?? 40) * MINUTE)},
        ${options.policy === undefined || options.policy === null ? null : JSON.stringify(options.policy)}::jsonb)
      returning id
    `.execute(database.db);
    const attemptId = inserted.rows[0]?.id ?? '';
    const questions: SeededQuestion[] = [];
    for (let index = 0; index < (options.count ?? 3); index += 1) {
      const question = await choice();
      questions.push(question);
      await sql`
        insert into exam_attempt_questions
          (attempt_id, question_id, position, section_position, section_name, marks, negative_marks)
        values (${attemptId}, ${question.id}, ${index + 1}, 1, 'Section 1', 1, 0)
      `.execute(database.db);
    }
    return { who, examId, attemptId, studentId: principal.userId, questions };
  }

  // --- http -------------------------------------------------------------------------------------

  const call = (
    who: string | null,
    method: string,
    path: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}), ...headers },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const answer = (f: Fixture, index: number, correct = true) => {
    const question = f.questions[index];
    if (!question) throw new Error('no question');
    return call(f.who, 'PUT', `${BASE}/${f.attemptId}/answers/${question.id}`, {
      answer: { optionId: correct ? question.correctOptionId : question.wrongOptionId },
    });
  };
  const mark = (f: Fixture, index: number) =>
    call(f.who, 'PATCH', `${BASE}/${f.attemptId}/questions/${f.questions[index]?.id ?? ''}/review`, {
      markedForReview: true,
    });
  const submit = (
    f: Fixture,
    body: Record<string, unknown> = { submissionType: 'MANUAL' },
    headers: Record<string, string> = {},
    who = f.who,
  ) => call(who, 'POST', `${BASE}/${f.attemptId}/submit`, body, headers);
  const force = (
    f: Fixture,
    body: Record<string, unknown> = {},
    who = 'portal',
    attemptId = f.attemptId,
  ) =>
    call(who, 'POST', `${PROCTOR}/${attemptId}/force-submit`, {
      reasonCode: 'MANUAL_PROCTOR_ACTION',
      reason: 'Suspicious behaviour in the room',
      idempotencyKey: `FORCE-${randomUUID()}`,
      ...body,
    });
  const proctorEvent = (f: Fixture, eventType: string) =>
    call(f.who, 'POST', `${BASE}/${f.attemptId}/proctor-events`, {
      eventType,
      occurredAt: new Date().toISOString(),
    });
  const expire = (f: Fixture) =>
    sql`update exam_attempts set expires_at = now() - interval '1 minute',
        started_at = now() - interval '50 minutes' where id = ${f.attemptId}`.execute(
      database.db,
    );
  const counts = async (attemptId: string) => {
    const result = await sql<{
      submissions: string;
      receipts: string;
      jobs: string;
      emails: string;
    }>`
      select
        (select count(*) from exam_submissions where attempt_id = ${attemptId}) as submissions,
        (select count(*) from exam_submission_receipts r
           join exam_submissions s on s.id = r.submission_id
          where s.attempt_id = ${attemptId}) as receipts,
        (select count(*) from exam_evaluation_jobs where attempt_id = ${attemptId}) as jobs,
        (select count(*) from email_notifications n
           join exam_submissions s on s.id::text = n.reference_id
          where n.reference_module = 'exam-submissions' and s.attempt_id = ${attemptId}) as emails
    `.execute(database.db);
    const row = result.rows[0];
    return {
      submissions: Number(row?.submissions),
      receipts: Number(row?.receipts),
      jobs: Number(row?.jobs),
      emails: Number(row?.emails),
    };
  };
  const attemptRow = (attemptId: string) =>
    database.db
      .selectFrom('exam_attempts')
      .select([
        'status',
        'submitted_at',
        'expires_at',
        'submission_type',
        'forced_reason',
        'forced_by',
        'forced_at',
      ])
      .where('id', '=', attemptId)
      .executeTakeFirstOrThrow();

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `ES-${run}`,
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
    // The migration seeds the receipt template for the organizations that existed then; a new
    // organization gets its own here (the same rows).
    const template = await database.db
      .insertInto('email_templates')
      .values({
        organization_id: orgA,
        name: 'Exam submission receipt',
        event_type: 'EXAM_SUBMISSION_RECEIPT',
        language: 'en',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`
      insert into email_template_versions
        (template_id, version, subject, html_body, text_body, status, activated_at)
      values (${template.id}, 1, 'Receipt {{receiptNumber}}',
        '<p>{{studentName}} {{examName}} {{receiptNumber}}</p>',
        '{{studentName}} {{examName}} {{receiptNumber}}', 'ACTIVE', now())
    `.execute(database.db);
    // The delivery job of the email suite takes the oldest queued email of any organization, so
    // this suite's receipt emails are parked far in the future (they are only counted, never sent).
    await sql`create or replace function park_emails_${sql.raw(run)}() returns trigger as $$
      begin
        if new.organization_id = '${sql.raw(orgA)}'::uuid then
          new.next_attempt_at := now() + interval '10 years';
        end if;
        return new;
      end $$ language plpgsql`.execute(database.db);
    await sql`create trigger trg_park_emails_${sql.raw(run)} before insert on email_notifications
      for each row execute function park_emails_${sql.raw(run)}()`.execute(database.db);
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
    auditEvents = built.auditSink.events;
  });

  afterAll(async () => {
    await sql`drop trigger if exists trg_park_emails_${sql.raw(run)} on email_notifications`.execute(
      database.db,
    );
    await sql`drop function if exists park_emails_${sql.raw(run)}()`.execute(database.db);
    await sql`delete from email_notifications where organization_id = ${orgA}`.execute(database.db);
    await app.close();
    await database.close();
  });

  // --- summary and manual submit ----------------------------------------------------------------

  it('summarizes the saved answers on the server and refuses to submit once finished', async () => {
    const f = await attempt({ count: 4 });
    data(await answer(f, 0));
    data(await answer(f, 1, false));
    data(await mark(f, 1));
    data(await mark(f, 2));
    const summary = data<Record<string, unknown>>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/submission-summary`),
    );
    expect(summary).toMatchObject({
      attemptId: f.attemptId,
      status: 'IN_PROGRESS',
      totalQuestions: 4,
      answered: 2,
      unanswered: 2,
      markedForReview: 2,
      answeredAndMarked: 1,
      canSubmit: true,
    });
    expect(summary.remainingTimeSeconds).toBeGreaterThan(39 * 60);
    expect(summary.serverTime).toEqual(expect.stringMatching(/Z$/));

    // Another student cannot read it.
    const other = await attempt({ count: 1 });
    expect((await call(other.who, 'GET', `${BASE}/${f.attemptId}/submission-summary`)).statusCode).toBe(404);
    expect((await call(null, 'GET', `${BASE}/${f.attemptId}/submission-summary`)).statusCode).toBe(401);

    data(await submit(f));
    expect(
      data<Record<string, unknown>>(
        await call(f.who, 'GET', `${BASE}/${f.attemptId}/submission-summary`),
      ),
    ).toMatchObject({
      status: 'SUBMITTED',
      answered: 2,
      unanswered: 2,
      markedForReview: 2,
      remainingTimeSeconds: 0,
      canSubmit: false,
    });
  });

  it('submits manually: one submission, receipt, result and receipt email, and a receipt for the student', async () => {
    const f = await attempt({ count: 3 });
    data(await answer(f, 0));
    data(await answer(f, 1));
    data(await mark(f, 2));
    const result = data<Submitted>(await submit(f));
    expect(result).toMatchObject({
      attemptId: f.attemptId,
      status: 'SUBMITTED',
      submissionType: 'MANUAL',
      autoSubmitted: false,
      answeredCount: 2,
      unansweredCount: 1,
      markedForReviewCount: 1,
    });
    expect(result.submissionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(result.receiptNumber).toMatch(new RegExp(`^REC-${String(new Date().getUTCFullYear())}-\\d{6}$`));
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    expect(await attemptRow(f.attemptId)).toMatchObject({
      status: 'SUBMITTED',
      submission_type: 'MANUAL',
    });

    // The email is one queued row with the unique key of the submission.
    const email = await sql<{ idempotency_key: string; status: string; event_type: string }>`
      select idempotency_key, status, event_type from email_notifications
      where reference_id = ${result.submissionId}`.execute(database.db);
    expect(email.rows).toEqual([
      {
        idempotency_key: `EXAM_SUBMISSION_RECEIPT:${result.submissionId}`,
        status: 'QUEUED',
        event_type: 'EXAM_SUBMISSION_RECEIPT',
      },
    ]);
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'exam-attempts.submit.manual' &&
          event.metadata?.event === 'EXAM_SUBMIT_MANUAL' &&
          event.metadata.submissionId === result.submissionId,
      ),
    ).toBe(true);

    const receipt = data<Record<string, unknown>>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/submission-receipt`),
    );
    expect(receipt).toMatchObject({
      receiptNumber: result.receiptNumber,
      submissionId: result.submissionId,
      attemptId: f.attemptId,
      submissionType: 'MANUAL',
      status: 'SUBMITTED',
      level: 'LEVEL_1',
      levelName: 'Level 1',
      totalQuestions: 3,
      answered: 2,
      unanswered: 1,
      markedForReview: 1,
      resultStatus: 'PENDING_REVIEW',
      documentUrl: null,
      examCycle: null,
    });
    expect(receipt.studentName).toEqual(expect.stringContaining('Submission Student'));
    // No marks, scores or outcome anywhere in what the student sees.
    for (const body of [JSON.stringify(receipt), JSON.stringify(result)]) {
      expect(body).not.toMatch(/marks|score|percentage|outcome|correct/i);
    }
    const loaded = await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`);
    expect(loaded.json<{ data: { status: string; submission: Record<string, unknown> } }>().data).toMatchObject({
      status: 'SUBMITTED',
      submission: { submissionId: result.submissionId, receiptNumber: result.receiptNumber },
    });
  });

  it('keeps the receipt private and unavailable while the exam is running', async () => {
    const f = await attempt({ count: 1 });
    const running = await call(f.who, 'GET', `${BASE}/${f.attemptId}/submission-receipt`);
    expect(running.statusCode).toBe(409);
    expect(errorOf(running).code).toBe('ATTEMPT_NOT_ACTIVE');
    data(await submit(f));
    const other = await attempt({ count: 1 });
    expect((await call(other.who, 'GET', `${BASE}/${f.attemptId}/submission-receipt`)).statusCode).toBe(404);
    expect((await call('portal', 'GET', `${BASE}/${f.attemptId}/submission-receipt`)).statusCode).toBe(403);
    expect((await call(null, 'GET', `${BASE}/${f.attemptId}/submission-receipt`)).statusCode).toBe(401);
    expect(
      (await call(f.who, 'GET', `${BASE}/${randomUUID()}/submission-receipt`)).statusCode,
    ).toBe(404);
  });

  it('returns the existing submission for every repeat and audits the duplicates', async () => {
    const f = await attempt({ count: 2 });
    data(await answer(f, 0));
    const first = data<Submitted>(await submit(f));
    const before = auditEvents.filter(
      (event) => event.action === 'exam-attempts.submit.duplicate-request',
    ).length;
    const again = data<Submitted>(await submit(f, { submissionType: 'AUTO' }));
    expect(again).toEqual(first);
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    const duplicates = auditEvents.filter(
      (event) => event.action === 'exam-attempts.submit.duplicate-request',
    );
    expect(duplicates.length).toBe(before + 1);
    expect(duplicates.at(-1)?.metadata).toMatchObject({
      event: 'EXAM_SUBMISSION_DUPLICATE_REQUEST',
      submissionId: first.submissionId,
    });
  });

  // --- idempotency --------------------------------------------------------------------------------

  it('replays the stored response for a retried idempotency key and refuses a reused key', async () => {
    const f = await attempt({ count: 2 });
    const key = `SUB-${f.attemptId.slice(0, 8)}-0001`;
    const first = await submit(f, { submissionType: 'MANUAL', idempotencyKey: key });
    const created = data<Submitted>(first);
    expect(first.headers['idempotent-replay']).toBeUndefined();
    const replay = await submit(f, { submissionType: 'MANUAL', idempotencyKey: key });
    expect(data<Submitted>(replay)).toEqual(created);
    expect(replay.headers['idempotent-replay']).toBe('true');
    // The header works as well as the body field.
    const viaHeader = await submit(f, { submissionType: 'MANUAL' }, { 'Idempotency-Key': key });
    expect(data<Submitted>(viaHeader)).toEqual(created);
    expect(viaHeader.headers['idempotent-replay']).toBe('true');
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    const stored = await sql<{ n: string }>`
      select count(*) as n from exam_submission_idempotency where idempotency_key = ${key}`.execute(
      database.db,
    );
    expect(stored.rows[0]?.n).toBe('1');

    // The same key for another attempt is refused and changes nothing.
    const other = await attempt({ count: 1 });
    const reused = await submit(other, { submissionType: 'MANUAL', idempotencyKey: key });
    expect(reused.statusCode).toBe(409);
    expect(errorOf(reused).code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await attemptRow(other.attemptId)).status).toBe('IN_PROGRESS');
    expect(await counts(other.attemptId)).toEqual({ submissions: 0, receipts: 0, jobs: 0, emails: 0 });

    // A malformed key is a validation error.
    expect((await submit(other, { submissionType: 'MANUAL', idempotencyKey: 'x' })).statusCode).toBe(400);
    expect((await submit(other, { submissionType: 'MANUAL' }, { 'Idempotency-Key': 'no' })).statusCode).toBe(400);
  });

  it('lets two simultaneous requests with one key create exactly one submission', async () => {
    const f = await attempt({ count: 2 });
    const key = `SUB-${f.attemptId.slice(0, 8)}-RACE`;
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => submit(f, { submissionType: 'MANUAL', idempotencyKey: key })),
    );
    const bodies = responses.map((response) => data<Submitted>(response));
    expect(new Set(bodies.map((body) => body.submissionId)).size).toBe(1);
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
  });

  // --- exactly once under races -------------------------------------------------------------------

  it('lets manual, timeout and forced submissions race and creates exactly one of everything', async () => {
    const f = await attempt({ count: 3 });
    data(await answer(f, 0));
    await expire(f);
    const [manual, worker, forced, again] = await Promise.all([
      submit(f),
      processExpiredExamAttempts(workerDeps()),
      force(f),
      submit(f, { submissionType: 'AUTO' }),
    ]);
    const submitted = data<Submitted>(manual);
    const forcedBody = data<Forced>(forced);
    expect(worker.failed).toBe(0);
    expect(data<Submitted>(again).submissionId).toBe(submitted.submissionId);
    expect(forcedBody.submissionId).toBe(submitted.submissionId);
    // Past the deadline the server clock decides: whoever won, it is a timeout.
    expect(submitted).toMatchObject({ status: 'AUTO_SUBMITTED', submissionType: 'TIMEOUT' });
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
  });

  it('lets a manual submit and a forced submit race before the deadline: the first one wins', async () => {
    for (let round = 0; round < 3; round += 1) {
      const f = await attempt({ count: 2 });
      data(await answer(f, 0));
      const [manual, forced] = await Promise.all([submit(f), force(f)]);
      const m = data<Submitted>(manual);
      const p = data<Forced>(forced);
      expect(p.submissionId).toBe(m.submissionId);
      expect(p.submissionType).toBe(m.submissionType);
      expect(['MANUAL', 'PROCTOR_FORCED']).toContain(m.submissionType);
      expect(p.alreadySubmitted).toBe(m.submissionType === 'MANUAL');
      expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
      const row = await attemptRow(f.attemptId);
      expect(row.status).toBe(m.submissionType === 'MANUAL' ? 'SUBMITTED' : 'FORCED_SUBMITTED');
    }
  });

  it('never creates a second receipt email, whatever calls the finalization again', async () => {
    const f = await attempt({ count: 2 });
    const outcomes = await Promise.all(
      [1, 2, 3].map(() =>
        withTransaction(database.db, (trx) =>
          finalizeExamAttempt(trx, {
            attemptId: f.attemptId,
            submissionType: 'MANUAL',
            actor: { type: 'STUDENT', id: f.studentId },
            now: new Date(),
            timeZone: 'Asia/Kolkata',
          }),
        ),
      ),
    );
    expect(outcomes.filter((outcome) => outcome?.created).length).toBe(1);
    const later = await withTransaction(database.db, (trx) =>
      finalizeExamAttempt(trx, {
        attemptId: f.attemptId,
        submissionType: 'TIMEOUT',
        actor: { type: 'SYSTEM', id: null },
        now: new Date(),
        timeZone: 'Asia/Kolkata',
      }),
    );
    expect(later).toMatchObject({ created: false, attemptStatus: 'SUBMITTED' });
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    // An attempt that does not exist is simply nothing to finalize.
    expect(
      await withTransaction(database.db, (trx) =>
        finalizeExamAttempt(trx, {
          attemptId: randomUUID(),
          submissionType: 'TIMEOUT',
          actor: { type: 'SYSTEM', id: null },
          now: new Date(),
          timeZone: 'Asia/Kolkata',
        }),
      ),
    ).toBeNull();
  });

  // --- the expiry worker --------------------------------------------------------------------------

  it('finalizes expired attempts without any browser, stamped with the deadline', async () => {
    const f = await attempt({ count: 3 });
    data(await answer(f, 0));
    data(await answer(f, 1));
    await expire(f);
    const before = await attemptRow(f.attemptId);
    expect(before.status).toBe('IN_PROGRESS');

    const run1 = await processExpiredExamAttempts(workerDeps());
    expect(run1.failed).toBe(0);
    expect(run1.processed).toBeGreaterThanOrEqual(1);
    const row = await attemptRow(f.attemptId);
    expect(row).toMatchObject({ status: 'AUTO_SUBMITTED', submission_type: 'TIMEOUT' });
    expect(row.submitted_at?.getTime()).toBe(row.expires_at.getTime());
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    const submission = await sql<{ submission_type: string; actor_type: string; answered_count: number }>`
      select submission_type, actor_type, answered_count from exam_submissions
      where attempt_id = ${f.attemptId}`.execute(database.db);
    expect(submission.rows[0]).toMatchObject({
      submission_type: 'TIMEOUT',
      actor_type: 'SYSTEM',
      answered_count: 2,
    });
    expect(workerAudit).toContain('exam-attempts.submit.timeout');

    // The student finds it submitted, with the receipt; running again changes nothing.
    const loaded = data<{ status: string; submission: { submissionType: string } }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`),
    );
    expect(loaded).toMatchObject({ status: 'AUTO_SUBMITTED', submission: { submissionType: 'TIMEOUT' } });
    expect(data<Submitted>(await submit(f))).toMatchObject({ submissionType: 'TIMEOUT', autoSubmitted: true });
    await processExpiredExamAttempts(workerDeps());
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
  });

  it('works through batches and leaves running attempts alone', async () => {
    const expired = await Promise.all([attempt({ count: 1 }), attempt({ count: 1 }), attempt({ count: 1 })]);
    const running = await attempt({ count: 1 });
    for (const f of expired) await expire(f);
    // Older attempts first: nothing else in the table is expired but the ones above (earlier
    // tests finalize theirs), so a batch of 2 handles exactly 2 of them.
    const first = await processExpiredExamAttempts(workerDeps(), { batchSize: 2 });
    expect(first).toMatchObject({ processed: 2, failed: 0, more: true });
    const second = await processExpiredExamAttempts(workerDeps(), { batchSize: 2 });
    expect(second).toMatchObject({ processed: 1, failed: 0, more: false });
    for (const f of expired) {
      expect((await attemptRow(f.attemptId)).status).toBe('AUTO_SUBMITTED');
      expect(await counts(f.attemptId)).toMatchObject({ submissions: 1, receipts: 1 });
    }
    expect((await attemptRow(running.attemptId)).status).toBe('IN_PROGRESS');
    expect(await processExpiredExamAttempts(workerDeps())).toMatchObject({ processed: 0, failed: 0 });
  });

  it('retries an attempt whose finalization failed, and skips one another worker holds', async () => {
    const failing = await attempt({ count: 1 });
    const held = await attempt({ count: 1 });
    await expire(failing);
    await expire(held);

    // A database error while finalizing: that attempt rolls back whole and is found again later.
    await sql`create or replace function fail_submission_${sql.raw(run)}() returns trigger as $$
      begin
        if new.attempt_id = '${sql.raw(failing.attemptId)}'::uuid then
          raise exception 'simulated outage';
        end if;
        return new;
      end $$ language plpgsql`.execute(database.db);
    await sql`create trigger trg_fail_submission_${sql.raw(run)} before insert on exam_submissions
      for each row execute function fail_submission_${sql.raw(run)}()`.execute(database.db);

    // The other worker: holds the row lock of `held` in an open transaction.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => undefined;
    const lockTaken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = database.db.transaction().execute(async (trx) => {
      await sql`select id from exam_attempts where id = ${held.attemptId} for update`.execute(trx);
      locked();
      await gate;
    });
    await lockTaken;
    try {
      const run = await processExpiredExamAttempts(workerDeps());
      expect(run.failed).toBe(1);
      // Neither was finalized: one failed, one was skipped without waiting for the lock.
      expect((await attemptRow(failing.attemptId)).status).toBe('IN_PROGRESS');
      expect((await attemptRow(held.attemptId)).status).toBe('IN_PROGRESS');
      expect(await counts(failing.attemptId)).toEqual({ submissions: 0, receipts: 0, jobs: 0, emails: 0 });
    } finally {
      release();
      await holder;
      await sql`drop trigger trg_fail_submission_${sql.raw(run)} on exam_submissions`.execute(database.db);
      await sql`drop function fail_submission_${sql.raw(run)}()`.execute(database.db);
    }

    const retry = await processExpiredExamAttempts(workerDeps());
    expect(retry.failed).toBe(0);
    for (const f of [failing, held]) {
      expect((await attemptRow(f.attemptId)).status).toBe('AUTO_SUBMITTED');
      expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    }
  });

  it('lets two workers run at once without finalizing anything twice', async () => {
    const batch = await Promise.all([1, 2, 3, 4].map(() => attempt({ count: 1 })));
    for (const f of batch) await expire(f);
    const [a, b] = await Promise.all([
      processExpiredExamAttempts(workerDeps()),
      processExpiredExamAttempts(workerDeps()),
    ]);
    expect(a.failed + b.failed).toBe(0);
    expect(a.processed + b.processed).toBeGreaterThanOrEqual(4);
    for (const f of batch) {
      expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    }
  });

  // --- forced submission --------------------------------------------------------------------------

  it('lets only authorized administrators of the organization force a submission', async () => {
    const f = await attempt({ count: 1 });
    const body = { reasonCode: 'MANUAL_PROCTOR_ACTION', reason: 'Looks suspicious', idempotencyKey: 'FORCE-AUTH-0001' };
    expect((await call(null, 'POST', `${PROCTOR}/${f.attemptId}/force-submit`, body)).statusCode).toBe(401);
    expect((await call(f.who, 'POST', `${PROCTOR}/${f.attemptId}/force-submit`, body)).statusCode).toBe(403);
    expect((await call('schoolAdmin', 'POST', `${PROCTOR}/${f.attemptId}/force-submit`, body)).statusCode).toBe(403);
    // Another organization's administrator does not even find it.
    expect((await call('portalOther', 'POST', `${PROCTOR}/${f.attemptId}/force-submit`, body)).statusCode).toBe(404);
    expect((await call('portal', 'POST', `${PROCTOR}/${randomUUID()}/force-submit`, body)).statusCode).toBe(404);
    expect((await attemptRow(f.attemptId)).status).toBe('IN_PROGRESS');

    // Validation: strict body, a reason, a key.
    for (const bad of [
      { ...body, reason: 'no' },
      { ...body, reasonCode: 'BECAUSE' },
      { ...body, idempotencyKey: undefined },
      { ...body, extra: true },
    ]) {
      expect((await call('portal', 'POST', `${PROCTOR}/${f.attemptId}/force-submit`, bad)).statusCode).toBe(400);
    }
    expect(permissionsForRole(ROLES.PORTAL_ADMIN)).toContain('attempts:force-submit');
    expect(permissionsForRole(ROLES.ORGANIZATION_ADMIN)).toContain('attempts:force-submit');
    expect(permissionsForRole(ROLES.SCHOOL_ADMIN)).not.toContain('attempts:force-submit');
    expect(permissionsForRole(ROLES.STUDENT)).not.toContain('attempts:force-submit');
  });

  it('forces a submission: FORCED_SUBMITTED, who and why, locked answers, one receipt', async () => {
    const f = await attempt({ count: 3 });
    data(await answer(f, 0));
    const result = data<Forced>(
      await force(f, { reasonCode: 'IDENTITY_MISMATCH', reason: 'ID did not match the student' }),
    );
    expect(result).toMatchObject({
      attemptId: f.attemptId,
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
      alreadySubmitted: false,
    });
    const row = await attemptRow(f.attemptId);
    expect(row).toMatchObject({
      status: 'FORCED_SUBMITTED',
      submission_type: 'PROCTOR_FORCED',
      forced_reason: 'ID did not match the student',
      forced_by: principals.get('portal')?.userId,
    });
    expect(row.forced_at).toBeInstanceOf(Date);
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    const submission = await sql<{ actor_type: string; actor_id: string; reason: string }>`
      select actor_type, actor_id, reason from exam_submissions where attempt_id = ${f.attemptId}`.execute(database.db);
    expect(submission.rows[0]).toMatchObject({
      actor_type: 'PROCTOR',
      actor_id: principals.get('portal')?.userId,
      reason: 'ID did not match the student',
    });
    const audited = auditEvents.find(
      (event) =>
        event.action === 'exam-attempts.submit.proctor-forced' &&
        event.metadata?.submissionId === result.submissionId,
    );
    expect(audited?.metadata).toMatchObject({
      event: 'EXAM_SUBMIT_PROCTOR_FORCED',
      reasonCode: 'IDENTITY_MISMATCH',
      reason: 'ID did not match the student',
      violationCount: 0,
    });

    // The student sees a forced status and a receipt, never the violation details.
    const loaded = data<{ status: string; submission: { submissionType: string } }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/questions`),
    );
    expect(loaded).toMatchObject({ status: 'FORCED_SUBMITTED', submission: { submissionType: 'PROCTOR_FORCED' } });
    const status = data<{ status: string; autoSubmitted: boolean }>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/status`),
    );
    expect(status).toMatchObject({ status: 'FORCED_SUBMITTED', autoSubmitted: false });
    const receipt = data<Record<string, unknown>>(
      await call(f.who, 'GET', `${BASE}/${f.attemptId}/submission-receipt`),
    );
    expect(receipt).toMatchObject({ status: 'FORCED_SUBMITTED', submissionType: 'PROCTOR_FORCED' });
    expect(JSON.stringify(receipt)).not.toMatch(/forced_reason|violation|identity|suspicious/i);
    // The student\'s own submit returns the forced submission (200), nothing new.
    expect(data<Submitted>(await submit(f))).toMatchObject({
      submissionId: result.submissionId,
      status: 'FORCED_SUBMITTED',
      submissionType: 'PROCTOR_FORCED',
    });

    // Already finished: a second force returns the same submission, changes nothing.
    const second = data<Forced>(await force(f));
    expect(second).toMatchObject({ submissionId: result.submissionId, alreadySubmitted: true, status: 'FORCED_SUBMITTED' });
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    expect((await attemptRow(f.attemptId)).forced_reason).toBe('ID did not match the student');
  });

  it('forces for the violation threshold only when the server counts enough violations', async () => {
    const f = await attempt({ count: 1, policy: { enabled: true, maxViolations: 3, flagAfter: 2, action: 'FLAG_FOR_REVIEW' } });
    const body = { reasonCode: 'PROCTORING_VIOLATION_THRESHOLD', reason: 'Threshold exceeded', violationCount: 99 };
    // The client claims 99; the server counts 0.
    const refused = await force(f, body);
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).code).toBe('THRESHOLD_NOT_REACHED');
    expect(errorOf(refused).details?.[0]?.issue).toContain('0 of 3');
    // Focus blur and outages are not violations.
    data(await proctorEvent(f, 'WINDOW_BLUR'), 201);
    data(await proctorEvent(f, 'NETWORK_DISCONNECTED'), 201);
    data(await proctorEvent(f, 'TAB_SWITCH'), 201);
    data(await proctorEvent(f, 'FULLSCREEN_EXIT'), 201);
    expect((await force(f, body)).statusCode).toBe(409);
    expect((await attemptRow(f.attemptId)).status).toBe('IN_PROGRESS');
    data(await proctorEvent(f, 'COPY_PASTE'), 201);
    const done = data<Forced>(await force(f, body));
    expect(done).toMatchObject({ status: 'FORCED_SUBMITTED', alreadySubmitted: false });
    const audited = auditEvents.find(
      (event) =>
        event.action === 'exam-attempts.submit.proctor-forced' &&
        event.metadata?.submissionId === done.submissionId,
    );
    expect(audited?.metadata).toMatchObject({
      reasonCode: 'PROCTORING_VIOLATION_THRESHOLD',
      threshold: 3,
      violationCount: 3,
      clientViolationCount: 99,
    });

    // A policy that is switched off never allows the threshold reason.
    const off = await attempt({ count: 1, policy: { enabled: false, maxViolations: 1, flagAfter: 1, action: 'FORCE_SUBMIT' } });
    data(await proctorEvent(off, 'TAB_SWITCH'), 201);
    data(await proctorEvent(off, 'TAB_SWITCH'), 201);
    expect((await force(off, body)).statusCode).toBe(409);
    expect((await attemptRow(off.attemptId)).status).toBe('IN_PROGRESS');
  });

  it('replays a forced submission for a retried key and refuses a key used for another attempt', async () => {
    const f = await attempt({ count: 1 });
    const body = { idempotencyKey: `FORCE-KEY-${f.attemptId.slice(0, 8)}` };
    const first = await force(f, body);
    const created = data<Forced>(first);
    const replay = await force(f, { ...body, reason: 'A different reason text' });
    expect(data<Forced>(replay)).toEqual(created);
    expect(replay.headers['idempotent-replay']).toBe('true');
    const other = await attempt({ count: 1 });
    const reused = await force(other, body);
    expect(reused.statusCode).toBe(409);
    expect(errorOf(reused).code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await attemptRow(other.attemptId)).status).toBe('IN_PROGRESS');
    // A submit key cannot be replayed as a force and the other way round.
    const key = `SUB-${other.attemptId.slice(0, 8)}-X1`;
    data(await submit(other, { submissionType: 'MANUAL', idempotencyKey: key }));
    const crossed = await force(other, { idempotencyKey: key });
    expect(crossed.statusCode).toBe(409);
    expect(errorOf(crossed).code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  // --- the proctoring policy through events ---------------------------------------------------------

  it('flags from the policy’s flag-after count and never ends the exam by default', async () => {
    const f = await attempt({ count: 1 });
    const severities: string[] = [];
    for (const type of ['FULLSCREEN_EXIT', 'TAB_SWITCH', 'CAMERA_DENIED', 'COPY_PASTE', 'TAB_SWITCH', 'TAB_SWITCH']) {
      const response = await proctorEvent(f, type);
      const recorded = data<{ recorded: boolean; attemptStatus?: string }>(response, 201);
      expect(recorded).toMatchObject({ recorded: true, duplicate: false });
      expect(recorded.attemptStatus).toBeUndefined();
      const row = await sql<{ severity: string }>`
        select severity from proctoring_events where attempt_id = ${f.attemptId}
        order by created_at desc, id limit 1`.execute(database.db);
      severities.push(row.rows[0]?.severity ?? '');
    }
    // The default policy (no policy stored on the attempt): flag from the 3rd violation, action
    // FLAG_FOR_REVIEW at 5: still running.
    expect(severities).toEqual(['WARNING', 'WARNING', 'CRITICAL', 'CRITICAL', 'CRITICAL', 'CRITICAL']);
    expect((await attemptRow(f.attemptId)).status).toBe('IN_PROGRESS');
    data(await submit(f));
    expect(auditEvents.some((event) => event.action === 'exam-attempts.proctor-flagged' && event.metadata?.violations === 6)).toBe(true);
  });

  it('only warns with the WARN action and ignores everything when the policy is off', async () => {
    const warn = await attempt({ count: 1, policy: { enabled: true, maxViolations: 2, flagAfter: 2, action: 'WARN' } });
    for (let index = 0; index < 4; index += 1) data(await proctorEvent(warn, 'TAB_SWITCH'), 201);
    expect((await attemptRow(warn.attemptId)).status).toBe('IN_PROGRESS');

    const off = await attempt({ count: 1, policy: { enabled: false, maxViolations: 1, flagAfter: 1, action: 'FORCE_SUBMIT' } });
    for (let index = 0; index < 3; index += 1) data(await proctorEvent(off, 'FULLSCREEN_EXIT'), 201);
    const flagged = await sql<{ n: string }>`
      select count(*) as n from proctoring_events
      where attempt_id = ${off.attemptId} and severity = 'CRITICAL'`.execute(database.db);
    expect(flagged.rows[0]?.n).toBe('0');
    expect((await attemptRow(off.attemptId)).status).toBe('IN_PROGRESS');
  });

  it('force-submits from the event that reaches the maximum, once, with the same flow', async () => {
    const f = await attempt({ count: 2, policy: { enabled: true, maxViolations: 3, flagAfter: 2, action: 'FORCE_SUBMIT' } });
    data(await answer(f, 0));
    data(await proctorEvent(f, 'TAB_SWITCH'), 201);
    data(await proctorEvent(f, 'WINDOW_BLUR'), 201);
    data(await proctorEvent(f, 'FULLSCREEN_EXIT'), 201);
    const last = data<{ recorded: boolean; attemptStatus?: string }>(await proctorEvent(f, 'COPY_PASTE'), 200);
    expect(last).toMatchObject({
      recorded: true,
      attemptStatus: 'FORCED_SUBMITTED',
      violation: true,
      violationCount: 3,
      maxViolations: 3,
      action: 'FORCE_SUBMIT',
    });
    expect(await attemptRow(f.attemptId)).toMatchObject({
      status: 'FORCED_SUBMITTED',
      submission_type: 'PROCTOR_FORCED',
      forced_by: null,
    });
    expect(await counts(f.attemptId)).toEqual({ submissions: 1, receipts: 1, jobs: 1, emails: 1 });
    const submission = await sql<{ actor_type: string }>`
      select actor_type from exam_submissions where attempt_id = ${f.attemptId}`.execute(database.db);
    expect(submission.rows[0]?.actor_type).toBe('SYSTEM');
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'exam-attempts.submit.proctor-forced' &&
          event.metadata?.reasonCode === 'PROCTORING_VIOLATION_THRESHOLD' &&
          event.metadata.threshold === 3 &&
          event.metadata.violationCount === 3,
      ),
    ).toBe(true);
    // Events stop; the student sees the generic forced message data only.
    const after = await proctorEvent(f, 'TAB_SWITCH');
    expect(after.statusCode).toBe(409);
    expect(errorOf(after).code).toBe('ATTEMPT_NOT_ACTIVE');
    expect(data<Submitted>(await submit(f))).toMatchObject({ status: 'FORCED_SUBMITTED' });
  });

  // --- locked after every terminal state ------------------------------------------------------------

  it('accepts no change to answers, review flags, navigation or sync after any terminal state', async () => {
    const manual = await attempt({ count: 1 });
    data(await submit(manual));
    const timeout = await attempt({ count: 1 });
    await expire(timeout);
    data(await submit(timeout));
    const forced = await attempt({ count: 1 });
    data(await force(forced));
    for (const [f, code] of [
      [manual, 'EXAM_ALREADY_SUBMITTED'],
      [timeout, 'EXAM_ALREADY_SUBMITTED'],
      [forced, 'ATTEMPT_NOT_ACTIVE'],
    ] as const) {
      const question = f.questions[0];
      if (!question) throw new Error('no question');
      const attempts = [
        await answer(f, 0),
        await call(f.who, 'PUT', `${BASE}/${f.attemptId}/answers/${question.id}`, { answer: null }),
        await mark(f, 0),
        await call(f.who, 'POST', `${BASE}/${f.attemptId}/navigate`, { questionId: question.id }),
        await call(f.who, 'POST', `${BASE}/${f.attemptId}/answers/sync`, {
          answers: [{ questionId: question.id, answer: { optionId: question.correctOptionId }, clientVersion: 9 }],
        }),
      ];
      for (const refused of attempts) {
        expect(refused.statusCode, `${f.attemptId} ${refused.body}`).toBe(409);
        expect(['EXAM_ALREADY_SUBMITTED', 'ATTEMPT_NOT_ACTIVE', 'EXAM_TIME_EXPIRED']).toContain(errorOf(refused).code);
      }
      expect(errorOf(attempts[0] as InjectResponse).code).toBe(code === 'EXAM_ALREADY_SUBMITTED' ? 'EXAM_ALREADY_SUBMITTED' : code);
      const saved = await sql<{ n: string }>`
        select count(*) as n from attempt_answers
        where attempt_id = ${f.attemptId} and answered_at is not null`.execute(database.db);
      expect(saved.rows[0]?.n).toBe('0');
    }
  });

  it('keeps unanswered attempts that were disqualified out of the submission flow', async () => {
    const f = await attempt({ count: 1 });
    await sql`update exam_attempts set status = 'DISQUALIFIED', disqualified_reason = 'test'
      where id = ${f.attemptId}`.execute(database.db);
    const refused = await submit(f);
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).code).toBe('ATTEMPT_NOT_ACTIVE');
    expect((await force(f)).statusCode).toBe(409);
    expect(await counts(f.attemptId)).toEqual({ submissions: 0, receipts: 0, jobs: 0, emails: 0 });
  });

  it('numbers receipts uniquely across concurrent submissions', async () => {
    const batch = await Promise.all([1, 2, 3, 4, 5].map(() => attempt({ count: 1 })));
    const results = await Promise.all(batch.map((f) => submit(f)));
    const numbers = results.map((response) => data<Submitted>(response).receiptNumber);
    expect(new Set(numbers).size).toBe(5);
  });
});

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
import { LevelEligibilityService } from '../../src/modules/level-eligibility/index.js';
import type { AuditInput, Auditor } from '../../src/observability/audit/audit-service.js';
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
 * Next-level eligibility (docs/level-eligibility-api.md) against PostgreSQL: eligibility created
 * when a qualified result is published, its idempotency, the Level 2 invitation, the start checks,
 * the rules snapshot, the same evaluation engine for Level 2 (and Level 3 eligibility after it)
 * and the administrator endpoints. Set TEST_DATABASE_URL to enable. Students carry no tenant.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;
const EXAMS = '/api/v1/student/exams';
const ATTEMPTS = '/api/v1/student/exam-attempts';
const ADMIN = '/api/v1/admin/exams';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Invitation {
  eligible: boolean;
  reason?: string;
  message?: string;
  status?: string;
  level?: string;
  levelName?: string;
  eligibilityId?: string;
  expiresAt?: string | null;
  exam?: {
    examId: string;
    level: string;
    name: string;
    status: string;
    startAt: string | null;
    endAt: string | null;
    durationMinutes: number;
    mode: string;
    feeAmount: string;
    feeRequired: boolean;
    feePaid: boolean;
    registrationStatus: string | null;
    needsSlot: boolean;
  };
  eligibility?: {
    eligible: boolean;
    checks: Record<string, { passed: boolean; code: string | null; message: string }>;
  };
}
type Checks = NonNullable<Invitation['eligibility']>;
interface Row {
  id: string;
  student_id: string;
  status: string;
  origin: string;
  source_attempt_id: string | null;
  target_exam_id: string;
  expires_at: Date | null;
  notified_at: Date | null;
  reason: string | null;
}

describe.skipIf(!url)('next-level eligibility (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const audited: AuditInput[] = [];
  let database: DatabaseHandle;
  let app: TestApp;
  /** What the application itself audited (the HTTP flows), next to `audited` (direct calls). */
  let appAudit: { action: string; metadata?: Record<string, unknown> }[] = [];
  let sequence = 0;
  let category: string;
  let otherCategory: string;
  let orgBCategory: string;
  const levels: Record<1 | 2 | 3, string> = { 1: '', 2: '', 3: '' };
  let orgBLevel2: string;
  let pool: SeededQuestion[] = [];

  const auditor: Auditor = {
    record: (input: AuditInput) => {
      audited.push(input);
      return Promise.resolve({} as never);
    },
  };
  const levelService = () =>
    new LevelEligibilityService({ db: database.db, audit: auditor, timeZone: 'Asia/Kolkata' });
  const evaluation = () =>
    new ExamEvaluationService({ db: database.db, audit: auditor, levels: levelService() });
  async function drain(): Promise<void> {
    for (;;) {
      const batch = await evaluation().processEvaluationBatch({ batchSize: 50, concurrency: 4 });
      if (batch.claimed === 0) return;
    }
  }

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(
    role: Role,
    organizationId = orgA,
    categoryId: string | null = category,
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `le.${run}.${n}@example.com`,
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
          full_name: `Level Student ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: categoryId,
          category_status: categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: categoryId ? null : 'NO_MATCHING_CATEGORY',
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

  /** A student signed in under `name`; returns the user id. */
  async function student(name: string, categoryId: string | null = category): Promise<string> {
    const principal = await createUser(ROLES.STUDENT, orgA, categoryId);
    principals.set(name, principal);
    return principal.userId;
  }
  const idOf = (name: string) => principals.get(name)?.userId ?? '';

  /** Points an exam at another template version (an administrator relinking it). */
  async function relink(examId: string, versionId: string): Promise<void> {
    await sql`alter table exams disable trigger trg_exams_template_link_locked`.execute(database.db);
    try {
      await sql`update exams set template_version_id = ${versionId} where id = ${examId}`.execute(
        database.db,
      );
    } finally {
      await sql`alter table exams enable trigger trg_exams_template_link_locked`.execute(
        database.db,
      );
    }
  }

  /** A published template version with 2 sections of 2 questions. */
  async function createTemplate(
    level: 1 | 2 | 3,
    options: { passPercentage?: number | null; navigation?: 'FREE' | 'LOCKED_SEQUENTIAL' } = {},
  ): Promise<string> {
    sequence += 1;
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
        name: `Level template ${String(sequence)}`,
        category_id: category,
        exam_level_id: levels[level],
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: options.navigation ?? 'FREE',
        negative_marking_enabled: false,
        negative_marks: null,
        overall_pass_percentage: options.passPercentage === undefined ? 40 : options.passPercentage,
        progression_type: 'NONE',
        progression_value: null,
        scoring_config: null,
        validation: null,
        validated_at: null,
        published_at: null,
        published_by: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const position of [1, 2]) {
      await sql`
        insert into exam_template_sections
          (version_id, position, name, question_count, topics, marks_per_question)
        values (${version.id}, ${position}, ${`Section ${String(position)}`}, 2, '[]'::jsonb, 1)
      `.execute(database.db);
    }
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    return version.id;
  }

  interface ExamOptions {
    level?: 1 | 2 | 3;
    status?: 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'CLOSED';
    startsInMinutes?: number;
    endsInMinutes?: number;
    fee?: number;
    feeFlag?: boolean;
    categoryId?: string;
    organizationId?: string;
    templateVersionId?: string | null;
    maxAttempts?: number;
    /** Give the exam fixed questions (default) instead of drawing from the bank. */
    fixedQuestions?: boolean;
  }
  async function createExam(options: ExamOptions = {}): Promise<string> {
    sequence += 1;
    const status = options.status ?? 'PUBLISHED';
    const organizationId = options.organizationId ?? orgA;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: options.categoryId ?? (organizationId === orgB ? orgBCategory : category),
        exam_level_id: organizationId === orgB ? orgBLevel2 : levels[options.level ?? 1],
        code: `LE-${run}-${String(sequence)}`,
        title: `Level exam ${String(sequence)}`,
        status,
        starts_at: new Date(Date.now() + (options.startsInMinutes ?? -30) * MINUTE),
        ends_at: new Date(Date.now() + (options.endsInMinutes ?? 240) * MINUTE),
        duration_minutes: 60,
        total_marks: 100,
        max_attempts: options.maxAttempts ?? 1,
        fee_amount: options.fee ?? 0,
        fee_required_for_first_attempt: options.feeFlag ?? false,
        published_at: status === 'DRAFT' ? null : new Date(),
        cancelled_at: status === 'CANCELLED' ? new Date() : null,
        proctoring_enabled: false,
        template_version_id: options.templateVersionId ?? null,
        pass_marks: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if ((options.fixedQuestions ?? true) && organizationId === orgA) {
      await attachExamQuestions(
        database.db,
        row.id,
        pool.slice(0, 2).map((question) => ({ id: question.id })),
      );
    }
    return row.id;
  }

  interface SourceOptions {
    level?: 1 | 2;
    results?: 'PUBLISHED' | 'PROVISIONAL';
    outcome?: 'PASS' | 'FAIL';
    qualification?: 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING_RANKING';
    nextLevel?: string | null;
    categoryId?: string;
  }

  /**
   * A finished attempt of the student at a source exam with its stored result and evaluation, as
   * the evaluation engine leaves them (without running it).
   */
  async function source(
    studentId: string,
    options: SourceOptions = {},
  ): Promise<{ examId: string; attemptId: string }> {
    const level = options.level ?? 1;
    const examId = await createExam({
      level,
      status: 'CLOSED',
      startsInMinutes: -900,
      endsInMinutes: -800,
      fixedQuestions: false,
      ...(options.categoryId ? { categoryId: options.categoryId } : {}),
    });
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${examId}, ${studentId}, ${registration.rows[0]?.id ?? ''}, 1, 'SUBMITTED',
        ${new Date(Date.now() - 850 * MINUTE)}, ${new Date(Date.now() - 800 * MINUTE)},
        ${new Date(Date.now() - 810 * MINUTE)})
      returning id
    `.execute(database.db);
    const attemptId = attempt.rows[0]?.id ?? '';
    const outcome = options.outcome ?? 'PASS';
    const resultStatus = options.results ?? 'PUBLISHED';
    const marks = outcome === 'PASS' ? 80 : 20;
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${orgA}, ${examId}, ${studentId}, ${attemptId}, 100, ${marks}, ${marks}, ${outcome},
        ${resultStatus}, now(), ${resultStatus === 'PUBLISHED' ? new Date() : null})
    `.execute(database.db);
    const qualification =
      options.qualification ?? (outcome === 'PASS' ? 'QUALIFIED' : 'NOT_QUALIFIED');
    const nextLevel =
      options.nextLevel === undefined ? `Level ${String(level + 1)}` : options.nextLevel;
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${orgA}, ${attemptId}, ${examId}, ${studentId}, ${options.categoryId ?? category}, 1,
              1, 'COMPLETED', true, 100, ${marks}, ${marks}, ${outcome}, ${qualification},
              ${nextLevel})
    `.execute(database.db);
    return { examId, attemptId };
  }

  async function pay(studentId: string): Promise<void> {
    await database.db
      .insertInto('payments')
      .values({
        organization_id: orgA,
        school_id: null,
        student_id: studentId,
        purpose: 'REGISTRATION_FEE',
        exam_registration_id: null,
        amount: '100.00',
        status: 'SUCCEEDED',
        provider: 'mock',
        idempotency_key: `le-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
  }

  const eligibilityRows = (examId: string) =>
    sql<Row>`select * from exam_level_eligibilities where target_exam_id = ${examId}
             order by created_at`
      .execute(database.db)
      .then((result) => result.rows);
  const rowOf = (studentId: string, examId: string) =>
    sql<Row>`select * from exam_level_eligibilities
             where student_id = ${studentId} and target_exam_id = ${examId}`
      .execute(database.db)
      .then((result) => result.rows[0]);
  const registrationOf = (studentId: string, examId: string) =>
    sql<{ status: string }>`select status from exam_registrations
                            where student_id = ${studentId} and exam_id = ${examId}`
      .execute(database.db)
      .then((result) => result.rows[0]);
  const notificationsOf = (studentId: string) =>
    sql<{ title: string; message: string; link: string | null; category: string }>`
      select title, message, link, category from notifications
      where user_id = ${studentId} and title like 'You have qualified%'`
      .execute(database.db)
      .then((result) => result.rows);
  const emailsOf = (studentId: string) =>
    sql<{ idempotency_key: string; status: string }>`
      select idempotency_key, status from email_notifications
      where recipient_user_id = ${studentId} and event_type = 'LEVEL_ELIGIBILITY'`
      .execute(database.db)
      .then((result) => result.rows);

  // --- http -----------------------------------------------------------------------------------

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
  const invitation = (who: string | null) => call(who, 'GET', `${EXAMS}/level-2`);
  const invitationOf = async (who: string) => data<Invitation>(await invitation(who));
  const eligibilityOf = async (who: string, examId: string) =>
    data<Checks>(await call(who, 'GET', `${EXAMS}/${examId}/eligibility`));

  /** A student of the main category who passes every start check of `examId` but the level. */
  async function readyToStart(name: string, examId: string): Promise<string> {
    const id = await student(name);
    await pay(id);
    await sql`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${id}, 'CONFIRMED', now()) on conflict do nothing
    `.execute(database.db);
    return id;
  }
  const consent = (who: string, examId: string) =>
    call(who, 'POST', `${EXAMS}/${examId}/consent`, { consentAccepted: true });
  const start = (who: string, examId: string, body: unknown = { consentConfirmed: true }) =>
    call(who, 'POST', `${EXAMS}/${examId}/start`, body);

  /** Answers every question of a running attempt (right ones when `right`) and submits it. */
  async function answerAndSubmit(who: string, attemptId: string, right: boolean): Promise<void> {
    const questions = await sql<{ question_id: string }>`
      select question_id from exam_attempt_questions where attempt_id = ${attemptId}
      order by position`.execute(database.db);
    for (const { question_id: questionId } of questions.rows) {
      const options = await sql<{ id: string; is_correct: boolean }>`
        select id, is_correct from question_options where question_id = ${questionId}
        order by position`.execute(database.db);
      const option = options.rows.find((candidate) => candidate.is_correct === right);
      data(
        await call(who, 'PUT', `${ATTEMPTS}/${attemptId}/answers/${questionId}`, {
          answer: { optionId: option?.id ?? '' },
        }),
      );
    }
    data(await call(who, 'POST', `${ATTEMPTS}/${attemptId}/submit`, { submissionType: 'MANUAL' }));
  }

  async function rankAndPublish(examId: string): Promise<number> {
    await drain();
    await evaluation().calculateExamRankings(examId);
    return data<{ published: number }>(
      await call('portal', 'POST', `${ADMIN}/${examId}/results/publish`, { confirm: true }),
    ).published;
  }

  async function startAttempt(who: string, examId: string): Promise<string> {
    data(await consent(who, examId));
    return data<{ attemptId: string }>(await start(who, examId), 201).attemptId;
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const makeCategory = async (organizationId: string, code: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: organizationId,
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
    category = await makeCategory(orgA, 'LE1');
    otherCategory = await makeCategory(orgA, 'LE2');
    orgBCategory = await makeCategory(orgB, 'LEB');
    const newLevel = async (organizationId: string, code: string, order: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: organizationId, code, name: code, sequence: order })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levels[1] = await newLevel(orgA, 'Level 1', 1);
    levels[2] = await newLevel(orgA, 'Level-2', 2);
    levels[3] = await newLevel(orgA, 'level_3', 3);
    orgBLevel2 = await newLevel(orgB, 'Level 2', 2);
    pool = [];
    for (let index = 0; index < 8; index += 1) {
      pool.push(
        await createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
      );
    }
    // The migration seeds the template for the organizations that existed then.
    const template = await database.db
      .insertInto('email_templates')
      .values({
        organization_id: orgA,
        name: 'Next level eligibility',
        event_type: 'LEVEL_ELIGIBILITY',
        language: 'en',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`
      insert into email_template_versions
        (template_id, version, subject, html_body, text_body, status, activated_at)
      values (${template.id}, 1, 'Qualified: {{levelName}}',
        '<p>{{studentName}} {{levelName}} {{examName}} {{examDate}}</p>',
        '{{studentName}} {{levelName}} {{examName}} {{examDate}}', 'ACTIVE', now())
    `.execute(database.db);
    // Other suites' email delivery job takes any queued email: park this suite's emails.
    await sql`create function park_emails_${sql.raw(run)}() returns trigger as $$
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
    principals.set('portalOther', await createUser(ROLES.PORTAL_ADMIN, orgB, null));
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
    appAudit = built.auditSink.events;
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

  // --- creation after publication -----------------------------------------------------------------

  it('makes a qualified student eligible when the Level 1 result is published, once', async () => {
    const level1 = await createExam({ level: 1, templateVersionId: await createTemplate(1) });
    const level2 = await createExam({
      level: 2,
      templateVersionId: await createTemplate(2),
      fixedQuestions: false,
    });
    const winner = await readyToStart('e2eWinner', level1);
    const loser = await readyToStart('e2eLoser', level1);
    const winnerAttempt = await startAttempt('e2eWinner', level1);
    const loserAttempt = await startAttempt('e2eLoser', level1);
    await answerAndSubmit('e2eWinner', winnerAttempt, true);
    await answerAndSubmit('e2eLoser', loserAttempt, false);

    // Evaluated but not published: nobody is eligible yet.
    await drain();
    await evaluation().calculateExamRankings(level1);
    expect(await eligibilityRows(level2)).toEqual([]);
    expect(await notificationsOf(winner)).toEqual([]);

    expect(await rankAndPublish(level1)).toBe(2);
    const rows = await eligibilityRows(level2);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      student_id: winner,
      status: 'ELIGIBLE',
      origin: 'QUALIFICATION',
      source_attempt_id: winnerAttempt,
    });
    expect(rows[0]?.notified_at).not.toBeNull();
    // The target exam's end is the eligibility's expiry.
    expect(rows[0]?.expires_at).not.toBeNull();
    expect(await rowOf(loser, level2)).toBeUndefined();

    // Registration, in-app notification and the email: one of each.
    expect(await registrationOf(winner, level2)).toEqual({ status: 'CONFIRMED' });
    const notices = await notificationsOf(winner);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ category: 'EXAM_SCHEDULE', link: '/app/student/level-2' });
    expect(notices[0]?.message).toContain('Duration: 60 minutes');
    expect(await emailsOf(winner)).toEqual([
      { idempotency_key: `LEVEL_ELIGIBILITY:${rows[0]?.id ?? ''}`, status: 'QUEUED' },
    ]);
    expect(await notificationsOf(loser)).toEqual([]);
    expect(await emailsOf(loser)).toEqual([]);
    // Published through the application: its audit has the creation.
    expect(appAudit.some((event) => event.action === 'level-eligibility.created')).toBe(true);

    // Processing the same results again (a retried publish, the sweep, a concurrent run) changes
    // nothing.
    const again = await Promise.all([
      levelService().processLevelQualification(winnerAttempt),
      levelService().processLevelQualification(winnerAttempt),
      levelService().processExamResults(level1),
    ]);
    expect(again.map((result) => result.created)).toEqual([0, 0, 0]);
    expect(await eligibilityRows(level2)).toHaveLength(1);
    expect(await notificationsOf(winner)).toHaveLength(1);
    expect(await emailsOf(winner)).toHaveLength(1);
    expect(await invitationOf('e2eWinner')).toMatchObject({
      eligible: true,
      status: 'ELIGIBLE',
      level: 'LEVEL_2',
    });
    expect((await invitationOf('e2eLoser')).reason).toBe('LEVEL_1_NOT_QUALIFIED');
  });

  it('uses the stored qualification of a published result, never a score', async () => {
    const level2 = await createExam({ level: 2 });
    const cases: [string, SourceOptions, boolean][] = [
      ['onlyQualifiedPublished', {}, true],
      ['provisional', { results: 'PROVISIONAL' }, false],
      ['notQualified', { outcome: 'PASS', qualification: 'NOT_QUALIFIED' }, false],
      ['pendingRanking', { qualification: 'PENDING_RANKING' }, false],
      ['failed', { outcome: 'FAIL' }, false],
      ['noNextLevel', { nextLevel: null }, false],
      ['otherCategory', { categoryId: otherCategory }, false],
    ];
    for (const [name, options] of cases) {
      const id = await student(name);
      const made = await source(id, options);
      await levelService().processLevelQualification(made.attemptId);
    }
    const eligible = (await eligibilityRows(level2)).map((row) => row.student_id);
    for (const [name, , expected] of cases) {
      expect(eligible.includes(idOf(name)), name).toBe(expected);
    }
  });

  it('leaves other organizations and other categories out', async () => {
    const level2 = await createExam({ level: 2 });
    const foreignLevel2 = await createExam({ organizationId: orgB });
    const otherCategoryLevel2 = await createExam({ level: 2, categoryId: otherCategory });
    const id = await student('scoped');
    const made = await source(id);
    await levelService().processLevelQualification(made.attemptId);
    expect(await rowOf(id, level2)).toBeDefined();
    expect(await rowOf(id, foreignLevel2)).toBeUndefined();
    expect(await rowOf(id, otherCategoryLevel2)).toBeUndefined();
  });

  it('invites the qualified students when the Level 2 exam is scheduled later', async () => {
    // Earlier tests left Level 2 exams of this category: park them so none is scheduled yet.
    await sql`update exams set status = 'CLOSED' where organization_id = ${orgA}
                and exam_level_id = ${levels[2]} and status = 'PUBLISHED'`.execute(database.db);
    const early = await student('earlyBird');
    const made = await source(early);
    // The result is published, but no Level 2 exam exists yet.
    expect(await levelService().processLevelQualification(made.attemptId)).toEqual({ created: 0 });
    expect((await invitationOf('earlyBird')).reason).toBe('NO_EXAM_SCHEDULED');

    // A draft exam is scheduled through the administrator endpoint: the invitation follows.
    const draft = await createExam({
      level: 2,
      status: 'DRAFT',
      templateVersionId: await createTemplate(2),
      fixedQuestions: false,
      startsInMinutes: 60,
      endsInMinutes: 180,
    });
    await sql`update exams set registration_closes_at = ${new Date(Date.now() + 30 * MINUTE)}
              where id = ${draft}`.execute(database.db);
    const updated = await sql<{ updated_at: Date }>`select updated_at from exams where id = ${draft}`
      .execute(database.db)
      .then((result) => result.rows[0]);
    const scheduled = await call('portal', 'POST', `/api/v1/admin/exam-events/${draft}/schedule`, {
      expectedUpdatedAt: updated?.updated_at.toISOString(),
    });
    expect(scheduled.statusCode, scheduled.body).toBe(200);
    expect(await rowOf(early, draft)).toMatchObject({ status: 'ELIGIBLE', origin: 'QUALIFICATION' });
    expect(await notificationsOf(early)).toHaveLength(1);
  });

  it('self-heals: the sweep and the start check create what a failed hook missed', async () => {
    const level2 = await createExam({ level: 2 });
    const swept = await student('sweepMe');
    await source(swept);
    const healed = await readyToStart('healMe', level2);
    await source(healed);
    expect(await rowOf(swept, level2)).toBeUndefined();

    const result = await levelService().processPendingQualifications({ limit: 500 });
    expect(result.created).toBeGreaterThanOrEqual(2);
    expect(await rowOf(swept, level2)).toBeDefined();
    expect(await rowOf(healed, level2)).toBeDefined();
    // Nothing is left to do: a second sweep creates nothing.
    expect((await levelService().processPendingQualifications({ limit: 500 })).created).toBe(0);

    // The start-time check creates the row on its own when it is missing.
    await sql`delete from exam_level_eligibilities where student_id = ${healed}`.execute(
      database.db,
    );
    expect((await eligibilityOf('healMe', level2)).checks['levelProgression']).toMatchObject({
      passed: true,
    });
    expect(await rowOf(healed, level2)).toMatchObject({ status: 'ELIGIBLE' });
  });

  // --- the Level 2 invitation ---------------------------------------------------------------------

  it('says why there is no invitation', async () => {
    await createExam({ level: 2 });
    await student('fresh');
    expect((await invitationOf('fresh')).reason).toBe('NO_LEVEL_1_RESULT');

    const pending = await student('waiting');
    await source(pending, { results: 'PROVISIONAL' });
    expect(await invitationOf('waiting')).toMatchObject({
      eligible: false,
      reason: 'LEVEL_1_RESULT_PENDING',
    });

    const failed = await student('failedOne');
    await source(failed, { outcome: 'FAIL' });
    expect(await invitationOf('failedOne')).toMatchObject({
      eligible: false,
      reason: 'LEVEL_1_NOT_QUALIFIED',
      message: 'Complete and pass the previous level to unlock this exam.',
    });

    // Not signed in, and not a student.
    expect((await invitation(null)).statusCode).toBe(401);
    expect((await invitation('portal')).statusCode).toBe(403);
  });

  it('shows the exam, its schedule and the checks to an eligible student', async () => {
    await sql`update exams set status = 'CLOSED' where organization_id = ${orgA}
                and exam_level_id = ${levels[2]} and status = 'PUBLISHED'`.execute(database.db);
    const level2 = await createExam({ level: 2, startsInMinutes: 60, endsInMinutes: 180 });
    const id = await student('invited');
    await pay(id);
    await levelService().processLevelQualification((await source(id)).attemptId);

    const invite = await invitationOf('invited');
    expect(invite).toMatchObject({
      eligible: true,
      status: 'ELIGIBLE',
      level: 'LEVEL_2',
      levelName: 'Level-2',
      exam: {
        examId: level2,
        level: 'LEVEL_2',
        status: 'SCHEDULED',
        durationMinutes: 60,
        mode: 'ONLINE',
        feeAmount: '0.00',
        feeRequired: false,
        feePaid: true,
        registrationStatus: 'CONFIRMED',
        needsSlot: false,
      },
    });
    expect(invite.exam?.startAt).not.toBeNull();
    expect(invite.eligibility?.checks['levelProgression']?.passed).toBe(true);
    // Every check key is there, including the new exam fee one.
    expect(Object.keys(invite.eligibility?.checks ?? {}).sort()).toEqual(
      [
        'category',
        'consent',
        'examFee',
        'levelProgression',
        'previousAttempt',
        'registration',
        'registrationFee',
        'schedule',
      ].sort(),
    );
    // Before the window the schedule check refuses, so the Start button stays off.
    expect(invite.eligibility?.checks['schedule']).toMatchObject({
      passed: false,
      code: 'BEFORE_WINDOW',
    });
    // Another student never sees it.
    await student('nosy');
    expect((await invitationOf('nosy')).eligible).toBe(false);
  });

  it('reports expired and withdrawn eligibility', async () => {
    const level2 = await createExam({ level: 2 });
    const expired = await student('expiredOne');
    await levelService().processLevelQualification((await source(expired)).attemptId);
    await sql`update exam_level_eligibilities set expires_at = ${new Date(Date.now() - MINUTE)}
              where student_id = ${expired}`.execute(database.db);
    expect(await invitationOf('expiredOne')).toMatchObject({
      eligible: false,
      reason: 'ELIGIBILITY_EXPIRED',
    });
    expect((await eligibilityOf('expiredOne', level2)).checks['levelProgression']).toMatchObject({
      passed: false,
      code: 'ELIGIBILITY_EXPIRED',
    });

    const revoked = await student('revokedOne');
    await levelService().processLevelQualification((await source(revoked)).attemptId);
    await sql`update exam_level_eligibilities set status = 'NOT_ELIGIBLE'
              where student_id = ${revoked}`.execute(database.db);
    expect(await invitationOf('revokedOne')).toMatchObject({
      eligible: false,
      reason: 'ELIGIBILITY_REVOKED',
    });
  });

  // --- starting -----------------------------------------------------------------------------------

  it('refuses a Level 2 start without eligibility, even when the API is called directly', async () => {
    const level2 = await createExam({ level: 2 });
    const id = await readyToStart('direct', level2);
    data(await consent('direct', level2));
    const refused = await start('direct', level2);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('EXAM_NOT_ELIGIBLE');
    expect(errorOf(refused).details?.map((item) => item.field)).toEqual(['LEVEL_PROGRESSION']);
    const attempts = await sql`select id from exam_attempts where student_id = ${id}`.execute(
      database.db,
    );
    expect(attempts.rows).toHaveLength(0);
  });

  it('starts Level 2 for an eligible student and captures the rules of the attempt', async () => {
    const template = await createTemplate(2, { passPercentage: 40 });
    const level2 = await createExam({
      level: 2,
      templateVersionId: template,
      fixedQuestions: false,
    });
    const id = await readyToStart('starter', level2);
    await levelService().processLevelQualification((await source(id)).attemptId);

    const consentId = data<{ consentId: string }>(await consent('starter', level2)).consentId;
    const started = data<{ attemptId: string; level: string }>(
      await start('starter', level2, { consentConfirmed: true, consentId }),
      201,
    );
    expect(started.level).toBe('LEVEL_2');
    const stored = await sql<{ rules_snapshot: Record<string, unknown> }>`
      select rules_snapshot from exam_attempts where id = ${started.attemptId}`
      .execute(database.db)
      .then((result) => result.rows[0]?.rules_snapshot);
    expect(stored).toMatchObject({
      version: 1,
      templateVersionId: template,
      durationMinutes: 60,
      navigationMode: 'FREE',
      overallPassPercentage: 40,
      answerKeyVersion: 1,
      questionPool: { selectionMode: 'RANDOM' },
    });
    expect((stored?.['questionPool'] as { sections: unknown[] }).sections).toHaveLength(2);
    // The questions are the Level 2 template's: 2 sections of 2.
    const questions = await sql<{ section_position: number }>`
      select section_position from exam_attempt_questions where attempt_id = ${started.attemptId}`
      .execute(database.db)
      .then((result) => result.rows);
    expect(questions.map((row) => row.section_position).sort()).toEqual([1, 1, 2, 2]);
  });

  it('checks the consent and system check references of a start request', async () => {
    const level2 = await createExam({ level: 2 });
    const id = await readyToStart('refs', level2);
    await levelService().processLevelQualification((await source(id)).attemptId);
    await readyToStart('refsOther', level2);
    data(await consent('refs', level2));
    const othersConsent = data<{ consentId: string }>(await consent('refsOther', level2)).consentId;

    const foreign = await start('refs', level2, {
      consentConfirmed: true,
      consentId: othersConsent,
    });
    expect(foreign.statusCode).toBe(400);
    expect(errorOf(foreign).details?.[0]?.field).toBe('consentId');
    const unknownCheck = await start('refs', level2, {
      consentConfirmed: true,
      systemCheckId: 'CHECK-UNKNOWN-1',
    });
    expect(unknownCheck.statusCode).toBe(400);

    data(
      await call('refs', 'POST', `${EXAMS}/${level2}/system-check`, {
        checkSessionId: 'CHECK-FAILED-1',
        results: [{ check: 'BROWSER', status: 'FAILED' }],
      }),
      201,
    );
    const failed = await start('refs', level2, {
      consentConfirmed: true,
      systemCheckId: 'CHECK-FAILED-1',
    });
    expect(failed.statusCode).toBe(403);
    expect(errorOf(failed).details?.[0]?.field).toBe('SYSTEM_CHECK');

    data(
      await call('refs', 'POST', `${EXAMS}/${level2}/system-check`, {
        checkSessionId: 'CHECK-PASSED-1',
        results: [{ check: 'BROWSER', status: 'PASSED' }],
      }),
      201,
    );
    data(
      await start('refs', level2, { consentConfirmed: true, systemCheckId: 'CHECK-PASSED-1' }),
      201,
    );
  });

  it('lets an administrator’s exceptional eligibility start the exam without a Level 1 result', async () => {
    const level2 = await createExam({ level: 2 });
    const id = await readyToStart('exception', level2);
    data(await consent('exception', level2));
    expect((await start('exception', level2)).statusCode).toBe(403);

    const granted = data<{ id: string; status: string; origin: string; sourceExam: unknown }>(
      await call('portal', 'POST', `${ADMIN}/${level2}/eligibility`, {
        studentId: id,
        reason: 'Qualified at an external round',
      }),
      201,
    );
    expect(granted).toMatchObject({ status: 'ELIGIBLE', origin: 'ADMIN', sourceExam: null });
    data(await start('exception', level2), 201);
  });

  it('requires the exam fee before the first attempt only when the exam asks for it', async () => {
    await sql`update exams set status = 'CLOSED' where organization_id = ${orgA}
                and exam_level_id = ${levels[2]} and status = 'PUBLISHED'`.execute(database.db);
    const free = await createExam({ level: 2, fee: 500, feeFlag: false });
    const charged = await createExam({ level: 2, fee: 500, feeFlag: true });
    const id = await student('feePayer');
    await pay(id);
    const made = await source(id);
    await levelService().processLevelQualification(made.attemptId);

    // The flag is off: the fee is not due before the first attempt.
    expect((await eligibilityOf('feePayer', free)).checks['examFee']).toMatchObject({
      passed: true,
      message: 'No exam fee is due.',
    });
    expect(await registrationOf(id, free)).toEqual({ status: 'CONFIRMED' });

    // The flag is on: the registration waits for the payment and the check refuses.
    expect(await registrationOf(id, charged)).toEqual({ status: 'PENDING_PAYMENT' });
    expect((await eligibilityOf('feePayer', charged)).checks['examFee']).toEqual({
      passed: false,
      code: 'EXAM_FEE_UNPAID',
      message: 'The exam fee must be paid before starting this exam.',
    });

    const registration = await sql<{ id: string }>`
      select id from exam_registrations where student_id = ${id} and exam_id = ${charged}`.execute(
      database.db,
    );
    await database.db
      .insertInto('payments')
      .values({
        organization_id: orgA,
        school_id: null,
        student_id: id,
        purpose: 'EXAM_FEE',
        exam_registration_id: registration.rows[0]?.id ?? null,
        amount: '500.00',
        status: 'SUCCEEDED',
        provider: 'mock',
        idempotency_key: `le-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
    expect((await eligibilityOf('feePayer', charged)).checks['examFee']).toMatchObject({
      passed: true,
      message: 'Exam fee is paid.',
    });
  });

  // --- rules snapshot -----------------------------------------------------------------------------

  it('keeps the rules of a started attempt when the exam’s template changes afterwards', async () => {
    const original = await createTemplate(2, { passPercentage: 40, navigation: 'FREE' });
    const level2 = await createExam({
      level: 2,
      templateVersionId: original,
      fixedQuestions: false,
    });
    const id = await readyToStart('frozen', level2);
    await levelService().processLevelQualification((await source(id)).attemptId);
    const attemptId = await startAttempt('frozen', level2);

    // The exam is relinked to a sequential template after the attempt started.
    const sequential = await createTemplate(2, { navigation: 'LOCKED_SEQUENTIAL' });
    await relink(level2, sequential);
    const loaded = data<{ navigationMode: string }>(
      await call('frozen', 'GET', `${ATTEMPTS}/${attemptId}/questions`),
    );
    expect(loaded.navigationMode).toBe('FREE');
  });

  it('evaluates by the pass percentage captured at start, not the current one', async () => {
    const lenient = await createTemplate(2, { passPercentage: 40 });
    const level2 = await createExam({
      level: 2,
      templateVersionId: lenient,
      fixedQuestions: false,
    });
    const id = await readyToStart('halfRight', level2);
    await levelService().processLevelQualification((await source(id)).attemptId);
    const attemptId = await startAttempt('halfRight', level2);
    const strict = await createTemplate(2, { passPercentage: 90 });
    await relink(level2, strict);

    const questions = await sql<{ question_id: string }>`
      select question_id from exam_attempt_questions where attempt_id = ${attemptId}
      order by position`.execute(database.db);
    for (const [index, { question_id: questionId }] of questions.rows.entries()) {
      const options = await sql<{ id: string; is_correct: boolean }>`
        select id, is_correct from question_options where question_id = ${questionId}
        order by position`.execute(database.db);
      const option = options.rows.find((candidate) => candidate.is_correct === index < 2);
      data(
        await call('halfRight', 'PUT', `${ATTEMPTS}/${attemptId}/answers/${questionId}`, {
          answer: { optionId: option?.id ?? '' },
        }),
      );
    }
    data(
      await call('halfRight', 'POST', `${ATTEMPTS}/${attemptId}/submit`, {
        submissionType: 'MANUAL',
      }),
    );
    await drain();
    const evaluated = await sql<{ result: string; percentage: string }>`
      select result, percentage from exam_evaluations where attempt_id = ${attemptId}`.execute(
      database.db,
    );
    // 50 % passes the captured 40 % bar although the exam now points to a 90 % template.
    expect(evaluated.rows[0]?.result).toBe('PASS');
    expect(Number(evaluated.rows[0]?.percentage)).toBe(50);
  });

  // --- Level 2 → Level 3 and the lifecycle of an eligibility ---------------------------------------

  it('evaluates Level 2 with the same engine and invites to Level 3 after publication', async () => {
    const level2 = await createExam({
      level: 2,
      templateVersionId: await createTemplate(2),
      fixedQuestions: false,
    });
    const level3 = await createExam({ level: 3, fixedQuestions: false });
    const id = await readyToStart('climber', level2);
    await levelService().processLevelQualification((await source(id)).attemptId);
    const attemptId = await startAttempt('climber', level2);
    await answerAndSubmit('climber', attemptId, true);
    expect(await rankAndPublish(level2)).toBe(1);

    const result = data<{
      result: { outcome: string; status: string };
      qualification: { status: string; nextLevel: string | null; nextExamAvailable: boolean };
    }>(await call('climber', 'GET', `${ATTEMPTS}/${attemptId}/result`));
    expect(result).toMatchObject({
      result: { outcome: 'PASS', status: 'QUALIFIED' },
      qualification: { status: 'QUALIFIED', nextLevel: 'LEVEL_3', nextExamAvailable: true },
    });
    // Level 3 eligibility exists (and its registration); the online engine still refuses it.
    expect(await rowOf(id, level3)).toMatchObject({ status: 'ELIGIBLE', origin: 'QUALIFICATION' });
    expect(await registrationOf(id, level3)).toEqual({ status: 'CONFIRMED' });
    expect((await eligibilityOf('climber', level3)).checks['levelProgression']).toMatchObject({
      passed: false,
      code: 'IN_PERSON_EXAM',
    });
  });

  it('marks the eligibility used only when the exam’s attempts are exhausted', async () => {
    const single = await createExam({ level: 2, maxAttempts: 1 });
    const double = await createExam({ level: 2, maxAttempts: 2 });
    const oneShot = await readyToStart('oneShot', single);
    const twoShot = await readyToStart('twoShot', double);
    await levelService().processLevelQualification((await source(oneShot)).attemptId);
    await levelService().processLevelQualification((await source(twoShot)).attemptId);

    await answerAndSubmit('oneShot', await startAttempt('oneShot', single), true);
    const used = await rowOf(oneShot, single);
    expect(used).toMatchObject({ status: 'USED' });
    await answerAndSubmit('twoShot', await startAttempt('twoShot', double), true);
    expect(await rowOf(twoShot, double)).toMatchObject({ status: 'ELIGIBLE' });
    // A used eligibility cannot be withdrawn.
    expect(
      errorOf(
        await call('portal', 'POST', `${ADMIN}/${single}/eligibility/${used?.id ?? ''}/revoke`, {
          reason: 'Mistake in the roster',
        }),
      ).code,
    ).toBe('ELIGIBILITY_LOCKED');
  });

  it('withdraws the eligibility when a re-evaluation un-qualifies the student', async () => {
    await sql`update exams set status = 'CLOSED' where organization_id = ${orgA}
                and exam_level_id = ${levels[2]} and status = 'PUBLISHED'`.execute(database.db);
    const level1 = await createExam({ level: 1, templateVersionId: await createTemplate(1) });
    const level2 = await createExam({ level: 2 });
    const stays = await readyToStart('reevalStays', level1);
    const goes = await readyToStart('reevalGoes', level1);
    const staysAttempt = await startAttempt('reevalStays', level1);
    const goesAttempt = await startAttempt('reevalGoes', level1);
    await answerAndSubmit('reevalStays', staysAttempt, true);
    await answerAndSubmit('reevalGoes', goesAttempt, true);
    expect(await rankAndPublish(level1)).toBe(2);
    expect(await eligibilityRows(level2)).toHaveLength(2);

    // One of them has already started Level 2: that eligibility is kept.
    await sql`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at)
      select ${orgA}, ${level2}, ${stays}, r.id, 1, 'IN_PROGRESS', now(),
             now() + interval '30 minutes'
      from exam_registrations r where r.student_id = ${stays} and r.exam_id = ${level2}
    `.execute(database.db);

    // The answer key was inverted: every right answer becomes wrong.
    await sql`
      update question_options set is_correct = not is_correct
      where question_id in (select question_id from exam_attempt_questions
                             where attempt_id in (${staysAttempt}, ${goesAttempt}))
    `.execute(database.db);
    data(
      await call('portal', 'POST', `${ADMIN}/${level1}/re-evaluate`, {
        answerKeyVersion: 2,
        reason: 'The answer key was inverted by mistake',
        scope: 'ALL_ATTEMPTS',
      }),
      202,
    );
    await drain();
    expect(await rowOf(goes, level2)).toMatchObject({ status: 'NOT_ELIGIBLE' });
    expect(await rowOf(stays, level2)).toMatchObject({ status: 'ELIGIBLE' });
    // The re-evaluation hook ran with the test's own service: it audited the withdrawal.
    expect(audited.some((event) => event.action === 'level-eligibility.revoked')).toBe(true);
  });

  // --- administrators -----------------------------------------------------------------------------

  it('lets an administrator switch the exam fee before the first attempt on and off', async () => {
    const examId = await createExam({ level: 2, fee: 250 });
    const read = async () =>
      data<{ feeRequiredForFirstAttempt: boolean; updatedAt: string }>(
        await call('portal', 'GET', `${ADMIN}/${examId}`),
      );
    expect((await read()).feeRequiredForFirstAttempt).toBe(false);
    const changed = data<{ feeRequiredForFirstAttempt: boolean }>(
      await call('portal', 'PUT', `${ADMIN}/${examId}`, {
        feeRequiredForFirstAttempt: true,
        expectedUpdatedAt: (await read()).updatedAt,
      }),
    );
    expect(changed.feeRequiredForFirstAttempt).toBe(true);
    const stored = await sql<{ fee_required_for_first_attempt: boolean }>`
      select fee_required_for_first_attempt from exams where id = ${examId}`.execute(database.db);
    expect(stored.rows[0]?.fee_required_for_first_attempt).toBe(true);
    expect(
      (await call('schoolAdmin', 'PUT', `${ADMIN}/${examId}`, { feeRequiredForFirstAttempt: false }))
        .statusCode,
    ).toBe(403);
  });

  it('lists, grants, revokes and syncs eligibility with authorization and audit', async () => {
    await sql`update exams set status = 'CLOSED' where organization_id = ${orgA}
                and exam_level_id = ${levels[2]} and status = 'PUBLISHED'`.execute(database.db);
    const level2 = await createExam({ level: 2 });
    const level1Exam = await createExam({ level: 1 });
    const qualified = await student('listedQualified');
    await levelService().processLevelQualification((await source(qualified)).attemptId);
    const outsider = await student('listedOutsider');
    const wrongCategory = await student('wrongCategory', otherCategory);

    const url = `${ADMIN}/${level2}/eligibility`;
    const listed = data<{ items: { studentId: string; status: string }[] }>(
      await call('portal', 'GET', `${url}?status=ELIGIBLE&search=Level`),
    );
    expect(listed.items.map((item) => item.studentId)).toContain(qualified);
    expect(listed.items.every((item) => item.status === 'ELIGIBLE')).toBe(true);
    expect(
      data<{ items: unknown[] }>(await call('portal', 'GET', `${url}?status=USED`)).items,
    ).toEqual([]);

    // Authorization: students and school admins are refused, another organization sees a 404.
    for (const who of ['listedQualified', 'schoolAdmin']) {
      expect((await call(who, 'GET', url)).statusCode, who).toBe(403);
      expect(
        (await call(who, 'POST', url, { studentId: outsider, reason: 'No permission' })).statusCode,
      ).toBe(403);
    }
    expect((await call('portalOther', 'GET', url)).statusCode).toBe(404);
    expect(
      (await call('portalOther', 'POST', url, { studentId: outsider, reason: 'Other org' }))
        .statusCode,
    ).toBe(404);
    expect((await call(null, 'GET', url)).statusCode).toBe(401);

    // Granting: validation, category, level, duplicates.
    expect((await call('portal', 'POST', url, { studentId: outsider })).statusCode).toBe(400);
    expect(
      (await call('portal', 'POST', url, { studentId: outsider, reason: 'no' })).statusCode,
    ).toBe(400);
    expect(
      (
        await call('portal', 'POST', url, {
          studentId: outsider,
          reason: 'Past expiry',
          expiresAt: new Date(Date.now() - MINUTE).toISOString(),
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await call('portal', 'POST', url, { studentId: wrongCategory, reason: 'Wrong category' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call('portal', 'POST', `${ADMIN}/${level1Exam}/eligibility`, {
          studentId: outsider,
          reason: 'Level 1 has none',
        })
      ).statusCode,
    ).toBe(400);
    const already = await call('portal', 'POST', url, {
      studentId: qualified,
      reason: 'Already qualified',
    });
    expect(already.statusCode).toBe(409);
    expect(errorOf(already).code).toBe('ALREADY_ELIGIBLE');

    const granted = data<{ id: string; status: string; origin: string; reason: string | null }>(
      await call('portal', 'POST', url, {
        studentId: outsider,
        reason: 'Wildcard entry by the organizer',
      }),
      201,
    );
    expect(granted).toMatchObject({
      status: 'ELIGIBLE',
      origin: 'ADMIN',
      reason: 'Wildcard entry by the organizer',
    });
    expect(await notificationsOf(outsider)).toHaveLength(1);
    expect(await registrationOf(outsider, level2)).toEqual({ status: 'CONFIRMED' });

    // Revoking, then granting again re-activates the same row.
    const revokeUrl = `${url}/${granted.id}/revoke`;
    expect((await call('portal', 'POST', revokeUrl, { reason: 'x' })).statusCode).toBe(400);
    expect(
      data<{ status: string }>(
        await call('portal', 'POST', revokeUrl, { reason: 'Granted by mistake' }),
      ).status,
    ).toBe('NOT_ELIGIBLE');
    expect(
      (await call('portalOther', 'POST', revokeUrl, { reason: 'Other organization' })).statusCode,
    ).toBe(404);
    expect(await invitationOf('listedOutsider')).toMatchObject({
      eligible: false,
      reason: 'ELIGIBILITY_REVOKED',
    });
    const again = data<{ id: string; status: string }>(
      await call('portal', 'POST', url, {
        studentId: outsider,
        reason: 'Granted again, correctly',
      }),
      201,
    );
    expect(again).toMatchObject({ id: granted.id, status: 'ELIGIBLE' });

    const actions = appAudit.map((event) => event.action);
    expect(actions).toContain('level-eligibility.granted');
    expect(actions).toContain('level-eligibility.revoked');
    expect(
      appAudit.find((event) => event.action === 'level-eligibility.revoked')?.metadata,
    ).toMatchObject({ reason: 'Granted by mistake', before: 'ELIGIBLE', after: 'NOT_ELIGIBLE' });

    // Sync creates the missing eligibility of a qualified student, once.
    const late = await student('syncLate');
    await source(late);
    const synced = data<{ created: number; alreadyEligible: number }>(
      await call('portal', 'POST', `${url}/sync`, {}),
    );
    expect(synced.created).toBeGreaterThanOrEqual(1);
    expect(await rowOf(late, level2)).toBeDefined();
    expect(
      data<{ created: number }>(await call('portal', 'POST', `${url}/sync`, {})).created,
    ).toBe(0);
    expect((await call('schoolAdmin', 'POST', `${url}/sync`, {})).statusCode).toBe(403);
  });
});

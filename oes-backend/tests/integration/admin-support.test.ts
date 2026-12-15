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
import { createRunnerQuestion } from '../helpers/exam-questions.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * The admin support lookup (docs/admin-support-api.md) against PostgreSQL: who may look
 * (Portal/Organization Admin, a School Admin only when the setting allows and only for their own
 * school), tenant isolation that answers 404, id validation, the timeline's sources, ordering,
 * filters and pagination, the allow-listed metadata (nothing sensitive), the audit of every lookup,
 * the monitoring links, and a timeline of 20,000 events. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/support';
const MINUTE = 60_000;

interface ErrorBody {
  error: { code: string; message: string };
}
interface TimelineEvent {
  id: string;
  occurredAt: string;
  type: string;
  status: string;
  title: string;
  description: string | null;
  correlationId: string | null;
  requestId: string | null;
  service: string | null;
  source: string;
  metadata: Record<string, string | number | boolean>;
}
interface Timeline {
  attempt: {
    attemptId: string;
    studentId: string;
    examId: string;
    examName: string;
    examLevel: string;
    attemptNumber: number;
    status: string;
    startedAt: string;
    submittedAt: string | null;
  };
  items: TimelineEvent[];
  pagination: {
    page: number;
    limit: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  links?: Record<string, string>;
}
interface StudentAttempts {
  student: {
    studentId: string;
    displayName: string;
    schoolName: string | null;
    categoryName: string | null;
  };
  attempts: {
    attemptId: string;
    examId: string;
    examName: string;
    examLevel: string;
    attemptNumber: number;
    status: string;
    startedAt: string;
    submittedAt: string | null;
  }[];
  truncated: boolean;
}
interface AuditRecord {
  action: string;
  outcome: string;
  resource: { type: string; id: string | null };
  metadata: Record<string, unknown>;
}

describe.skipIf(!url)('Admin support lookup (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sink: { events: AuditRecord[] };
  let withLinks: TestApp;
  let limited: TestApp;
  let sequence = 0;
  let levelId: string;
  let categoryId: string;
  let schoolOne: string;
  let schoolTwo: string;
  /** The seeded attempt and its student (school one). */
  const f = {
    studentId: '',
    otherStudentId: '',
    attemptId: '',
    examId: '',
    otherAttemptId: '',
    outsiderStudentId: '',
    outsiderAttemptId: '',
  };
  const perf: Record<string, number> = {};

  const call = (who: string | null, path: string, application: TestApp = app) =>
    application.inject({
      method: 'GET',
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;
  const timelineUrl = (attemptId: string, query = '') =>
    `${BASE}/attempts/${attemptId}/timeline${query}`;

  async function createUser(role: Role, schoolId: string | null, organization = orgA) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organization,
        school_id: schoolId,
        email: `sup.${run}.${n}@example.com`,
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
          organization_id: organization,
          school_id: schoolId,
          school_name_other: null,
          full_name: `Asha Sharma Rao ${n}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian Secret Name',
          address: 'Secret street address 12',
          category_id: categoryId,
          category_status: 'ASSIGNED',
          category_review_reason: null,
        })
        .execute();
    }
    const principal: Principal = {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: organization, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    return principal;
  }

  async function createExam(title: string): Promise<string> {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: categoryId,
        exam_level_id: levelId,
        code: `SUP-${run}-${String(sequence)}`,
        title,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 60 * MINUTE),
        ends_at: new Date(Date.now() + 600 * MINUTE),
        duration_minutes: 60,
        total_marks: 100,
        max_attempts: 3,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: true,
        template_version_id: null,
        pass_marks: 40,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createAttempt(
    examId: string,
    studentId: string,
    schoolId: string | null,
    options: { startedMinutesAgo?: number; submitted?: boolean } = {},
  ): Promise<string> {
    const registration = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${studentId}, 'CONFIRMED', now())
      on conflict (exam_id, student_id) do update set status = 'CONFIRMED' returning id
    `.execute(database.db);
    const started = new Date(Date.now() - (options.startedMinutesAgo ?? 50) * MINUTE);
    const inserted = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${schoolId}, ${examId}, ${studentId}, ${registration.rows[0]?.id ?? ''},
        1, ${options.submitted ? 'SUBMITTED' : 'IN_PROGRESS'},
        ${started}, ${new Date(started.getTime() + 60 * MINUTE)},
        ${options.submitted ? new Date(started.getTime() + 45 * MINUTE) : null})
      returning id
    `.execute(database.db);
    return inserted.rows[0]?.id ?? '';
  }

  async function seedRichAttempt(): Promise<void> {
    const started = Date.now() - 50 * MINUTE;
    const at = (minutes: number) => new Date(started + minutes * MINUTE);
    const retention = new Date(Date.now() + 30 * 86_400_000);
    const questions = [
      await createRunnerQuestion(database.db, { organizationId: orgA, categoryId }),
      await createRunnerQuestion(database.db, { organizationId: orgA, categoryId }),
      await createRunnerQuestion(database.db, { organizationId: orgA, categoryId }),
    ];
    for (const [index, question] of questions.entries()) {
      await sql`
        insert into exam_attempt_questions
          (attempt_id, question_id, position, section_position, section_name, marks, negative_marks)
        values (${f.attemptId}, ${question.id}, ${index + 1}, 1, 'Section 1', 1, 0)
      `.execute(database.db);
    }
    // Two answered or marked questions and one only visited: their content must never show.
    await sql`
      insert into attempt_answers
        (attempt_id, question_id, answer_text, answered_at, answer_version, is_marked_for_review)
      values
        (${f.attemptId}, ${questions[0]?.id ?? ''}, 'SECRET-ANSWER-TEXT', ${at(5)}, 2, false),
        (${f.attemptId}, ${questions[1]?.id ?? ''}, null, null, 0, true),
        (${f.attemptId}, ${questions[2]?.id ?? ''}, null, null, 0, false)
    `.execute(database.db);
    const proctor = async (
      minutes: number,
      type: string,
      severity: string,
      extra: { correlation?: string; confidence?: number; source?: string } = {},
    ) =>
      sql`
        insert into proctoring_events
          (organization_id, attempt_id, student_id, event_type, severity, occurred_at, details,
           retention_until, source, correlation_id, confidence)
        values (${orgA}, ${f.attemptId}, ${f.studentId}, ${type}, ${severity}, ${at(minutes)},
          ${JSON.stringify({ secret: 'SECRET-DETAIL', shortcut: 'DEVTOOLS' })}::jsonb,
          ${retention}, ${extra.source ?? 'CLIENT'}, ${extra.correlation ?? null},
          ${extra.confidence ?? null})
      `.execute(database.db);
    await proctor(10, 'NETWORK_DISCONNECTED', 'INFO', { correlation: 'cor_net_1' });
    await proctor(11, 'NETWORK_RECONNECTED', 'INFO', { correlation: 'cor_net_1' });
    await proctor(12, 'FULLSCREEN_EXIT', 'WARNING');
    await proctor(20, 'NO_FACE', 'WARNING', { source: 'SERVER', confidence: 0.91 });
    await proctor(21, 'TAB_SWITCH', 'INFO');
    await proctor(22, 'SESSION_STARTED', 'INFO', { source: 'SERVER' });
    await sql`
      insert into proctoring_snapshots
        (organization_id, attempt_id, captured_at, storage_key, content_type, size_bytes, sha256,
         retention_until, analysis_status, capture_trigger)
      values (${orgA}, ${f.attemptId}, ${at(20)}, 'private/secret/storage-key.jpg', 'image/jpeg',
        1000, ${'a'.repeat(64)}, ${retention}, 'FAILED', 'VIOLATION')
    `.execute(database.db);
    await sql`
      insert into exam_system_checks
        (organization_id, student_id, exam_id, check_session_id, overall_status, results)
      values (${orgA}, ${f.studentId}, ${f.examId}, ${`CHECK-${run}-0001`}, 'FAILED', '[]'::jsonb)
    `.execute(database.db);
    await sql`
      insert into login_events
        (user_id, identifier_type, result, failure_reason, role, remember_me, correlation_id, ip,
         created_at)
      values
        (${f.studentId}, 'email', 'SUCCESS', null, 'STUDENT', false, 'cor_login_1', '203.0.113.9',
         ${new Date(started - 5 * MINUTE)}),
        (${f.studentId}, 'email', 'FAILURE', 'INVALID_CREDENTIALS', 'STUDENT', false, 'cor_login_0',
         '203.0.113.9', ${new Date(started - 9 * MINUTE)})
    `.execute(database.db);
    await sql`
      insert into auth_sessions
        (user_id, token_hash, access_expires_at, remember_me, idle_timeout_minutes, last_seen_at,
         expires_at, revoked_at, revoked_reason, ip)
      values (${f.studentId}, ${`hash-${run}-1`}, now(), false, 30, now(), now(),
        ${at(30)}, 'EXAM_SESSION_REPLACED', '203.0.113.9')
    `.execute(database.db);
    await sql`
      insert into audit_events
        (id, occurred_at, action, outcome, actor_type, resource_type, resource_id, correlation_id,
         metadata, hash)
      values
        (${randomUUID()}, ${at(0)}, 'exam-attempts.started', 'success', 'user', 'exam-attempt',
         ${f.attemptId}, 'cor_start_1', '{}'::jsonb, 'h1'),
        (${randomUUID()}, ${at(45)}, 'exam-attempts.submit.manual', 'success', 'user',
         'exam-attempt', ${f.attemptId}, 'cor_submit_1', '{}'::jsonb, 'h2'),
        (${randomUUID()}, ${at(23)}, 'exam-attempts.proctor-flagged', 'success', 'system',
         'exam-attempt', ${f.attemptId}, 'cor_flag_1', '{"secret":"SECRET-AUDIT"}'::jsonb, 'h3')
    `.execute(database.db);
    await sql`
      insert into exam_submissions
        (organization_id, attempt_id, student_id, submission_type, submitted_at, receipt_number,
         actor_type, answered_count, unanswered_count, marked_count)
      values (${orgA}, ${f.attemptId}, ${f.studentId}, 'MANUAL', ${at(45)}, ${`REC-${run}-1`},
        'STUDENT', 1, 2, 1)
    `.execute(database.db);
    await sql`
      update exam_attempts set status = 'SUBMITTED', submitted_at = ${at(45)}
      where id = ${f.attemptId}
    `.execute(database.db);
    await sql`
      insert into exam_evaluation_jobs
        (organization_id, attempt_id, exam_id, answer_key_version, status, attempts, created_at,
         completed_at, last_error_message)
      values (${orgA}, ${f.attemptId}, ${f.examId}, 1, 'COMPLETED', 1, ${at(46)}, ${at(47)},
        'SECRET-ERROR-MESSAGE')
    `.execute(database.db);
    await sql`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status, published_at)
      values (${orgA}, ${schoolOne}, ${f.examId}, ${f.studentId}, ${f.attemptId}, 100, 80, 80,
        'PASS', 'PUBLISHED', ${at(49)})
    `.execute(database.db);
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    categoryId = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `SUP-${run}`,
          name: `Support category ${run}`,
          min_age: 9,
          max_age: 16,
          min_grade: 4,
          max_grade: 10,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: 'Level 2', name: 'Support level', sequence: 2 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    schoolOne = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: orgA, name: `Support School One ${run}`, is_active: true })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    schoolTwo = (
      await database.db
        .insertInto('schools')
        .values({ organization_id: orgA, name: `Support School Two ${run}`, is_active: true })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN, null));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN, null));
    principals.set('schoolOne', await createUser(ROLES.SCHOOL_ADMIN, schoolOne));
    principals.set('schoolTwo', await createUser(ROLES.SCHOOL_ADMIN, schoolTwo));
    principals.set('student', await createUser(ROLES.STUDENT, schoolOne));
    principals.set('otherStudent', await createUser(ROLES.STUDENT, schoolOne));
    principals.set('outsider', await createUser(ROLES.STUDENT, schoolTwo));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, null, orgB));
    f.studentId = principals.get('student')?.userId ?? '';
    f.otherStudentId = principals.get('otherStudent')?.userId ?? '';
    f.outsiderStudentId = principals.get('outsider')?.userId ?? '';
    f.examId = await createExam(`Support exam ${run}`);
    f.attemptId = await createAttempt(f.examId, f.studentId, schoolOne, { submitted: true });
    f.otherAttemptId = await createAttempt(f.examId, f.otherStudentId, schoolOne);
    f.outsiderAttemptId = await createAttempt(f.examId, f.outsiderStudentId, schoolTwo);
    await seedRichAttempt();

    const sessionResolver = {
      resolve: (request: RequestLike) => {
        const who = request.headers['x-test-user'];
        return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
      },
    };
    const built = await buildTestApp({ env, dbSettings: true, sessionResolver });
    app = built.app;
    sink = built.auditSink;
    withLinks = (
      await buildTestApp({
        env: {
          ...env,
          GRAFANA_BASE_URL: 'https://grafana.example.com',
          LOGS_BASE_URL: 'https://logs.example.com/',
          TRACE_BASE_URL: 'http://insecure.example.com',
          SENTRY_BASE_URL: 'https://sentry.example.com',
        },
        dbSettings: true,
        sessionResolver,
      })
    ).app;
    limited = (
      await buildTestApp({
        env: { ...env, SUPPORT_RATE_LIMIT_PER_MINUTE: '3' },
        dbSettings: true,
        sessionResolver,
      })
    ).app;
  }, 120_000);

  afterAll(async () => {
    await sql`
      delete from system_settings
      where organization_id = ${orgA} and key = 'support.school-admin-access'
    `.execute(database.db);
    await limited.close();
    await withLinks.close();
    await app.close();
    await database.close();
    process.stdout.write(`\nadmin-support timings (ms): ${JSON.stringify(perf)}\n`);
  });

  // ==============================================================================================
  // Who may look
  // ==============================================================================================
  describe('access', () => {
    it('refuses an anonymous caller and a student', async () => {
      expect((await call(null, `${BASE}/students/${f.studentId}/attempts`)).statusCode).toBe(401);
      expect((await call('student', `${BASE}/students/${f.studentId}/attempts`)).statusCode).toBe(
        403,
      );
      expect((await call('student', timelineUrl(f.attemptId))).statusCode).toBe(403);
    });

    it('lets the portal and organization admins look', async () => {
      expect((await call('portal', `${BASE}/students/${f.studentId}/attempts`)).statusCode).toBe(
        200,
      );
      expect((await call('orgAdmin', timelineUrl(f.attemptId))).statusCode).toBe(200);
    });

    it('keeps school admins out until the organization allows them', async () => {
      const refused = await call('schoolOne', `${BASE}/students/${f.studentId}/attempts`);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).code).toBe('SUPPORT_ACCESS_DISABLED');
      expect((await call('schoolOne', timelineUrl(f.attemptId))).statusCode).toBe(403);
    });

    it('answers 404 for another organization, never 403', async () => {
      const student = await call('portalB', `${BASE}/students/${f.studentId}/attempts`);
      expect(student.statusCode).toBe(404);
      expect(errorOf(student).code).toBe('STUDENT_NOT_FOUND');
      const attempt = await call('portalB', timelineUrl(f.attemptId));
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).code).toBe('ATTEMPT_NOT_FOUND');
    });

    it('with the setting on, a school admin sees only their own school', async () => {
      await sql`
        insert into system_settings (scope, organization_id, key, value)
        values ('ORGANIZATION', ${orgA}, 'support.school-admin-access', 'true'::jsonb)
      `.execute(database.db);
      try {
        const own = data<StudentAttempts>(
          await call('schoolOne', `${BASE}/students/${f.studentId}/attempts`),
        );
        expect(own.attempts).toHaveLength(1);
        expect((await call('schoolOne', timelineUrl(f.attemptId))).statusCode).toBe(200);
        // another school's student and attempt: 404, exactly like an unknown id
        const student = await call('schoolOne', `${BASE}/students/${f.outsiderStudentId}/attempts`);
        expect(student.statusCode).toBe(404);
        expect(errorOf(student).code).toBe('STUDENT_NOT_FOUND');
        expect((await call('schoolOne', timelineUrl(f.outsiderAttemptId))).statusCode).toBe(404);
        expect((await call('schoolTwo', timelineUrl(f.attemptId))).statusCode).toBe(404);
        // the organization-level admin still sees every school
        expect((await call('portal', timelineUrl(f.outsiderAttemptId))).statusCode).toBe(200);
      } finally {
        await sql`
          delete from system_settings
          where organization_id = ${orgA} and key = 'support.school-admin-access'
        `.execute(database.db);
      }
      expect((await call('schoolOne', timelineUrl(f.attemptId))).statusCode).toBe(403);
    });

    it('rejects ids that are not UUIDs and answers 404 for unknown ones', async () => {
      expect((await call('portal', `${BASE}/students/not-a-uuid/attempts`)).statusCode).toBe(400);
      expect((await call('portal', timelineUrl('12345'))).statusCode).toBe(400);
      expect((await call('portal', `${BASE}/students/${randomUUID()}/attempts`)).statusCode).toBe(
        404,
      );
      expect((await call('portal', timelineUrl(randomUUID()))).statusCode).toBe(404);
    });

    it('limits lookups per account', async () => {
      const codes: number[] = [];
      for (let index = 0; index < 5; index += 1) {
        codes.push(
          (await call('portal', `${BASE}/students/${f.studentId}/attempts`, limited)).statusCode,
        );
      }
      expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
      expect(codes.slice(3)).toEqual([429, 429]);
    });
  });

  // ==============================================================================================
  // Student attempts
  // ==============================================================================================
  describe('student attempts', () => {
    it('lists the attempts with a minimal student block', async () => {
      const response = await call('portal', `${BASE}/students/${f.studentId}/attempts`);
      expect(response.headers['cache-control']).toBe('private, no-store');
      const body = data<StudentAttempts>(response);
      expect(body.student.studentId).toBe(f.studentId);
      expect(body.student.displayName).toMatch(/^A\. S\. R\. \d+\.$/);
      expect(body.student.schoolName).toBe(`Support School One ${run}`);
      expect(body.student.categoryName).toBe(`Support category ${run}`);
      expect(body.attempts).toHaveLength(1);
      expect(body.attempts[0]).toMatchObject({
        attemptId: f.attemptId,
        examId: f.examId,
        examName: `Support exam ${run}`,
        examLevel: 'LEVEL_2',
        attemptNumber: 1,
        status: 'SUBMITTED',
      });
      expect(body.truncated).toBe(false);
      for (const secret of [
        'example.com',
        '+917',
        'Guardian Secret',
        'Secret street',
        '2015-05-01',
        'Asha',
      ]) {
        expect(response.body).not.toContain(secret);
      }
    });

    it('returns an empty list for a student with no attempts', async () => {
      const principal = await createUser(ROLES.STUDENT, schoolOne);
      principals.set('noAttempts', principal);
      const body = data<StudentAttempts>(
        await call('portal', `${BASE}/students/${principal.userId}/attempts`),
      );
      expect(body.attempts).toEqual([]);
    });

    it('answers 404 for a user that is not a student', async () => {
      const admin = principals.get('portal')?.userId ?? '';
      expect((await call('portal', `${BASE}/students/${admin}/attempts`)).statusCode).toBe(404);
    });
  });

  // ==============================================================================================
  // Timeline
  // ==============================================================================================
  describe('timeline', () => {
    let all: Timeline;

    it('merges every source in chronological order', async () => {
      const response = await call('portal', timelineUrl(f.attemptId));
      expect(response.headers['cache-control']).toBe('private, no-store');
      all = data<Timeline>(response);
      expect(all.attempt).toMatchObject({
        attemptId: f.attemptId,
        studentId: f.studentId,
        examId: f.examId,
        examLevel: 'LEVEL_2',
        status: 'SUBMITTED',
      });
      const times = all.items.map((item) => Date.parse(item.occurredAt));
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      const types = all.items.map((item) => item.type);
      for (const expected of [
        'LOGIN_FAILED',
        'LOGIN_SUCCESS',
        'EXAM_STARTED',
        'QUESTION_PAPER_LOADED',
        'ANSWER_SAVED',
        'NETWORK_DISCONNECTED',
        'NETWORK_RECONNECTED',
        'FULLSCREEN_EXITED',
        'PROCTOR_WARNING',
        'PROCTOR_EVENT',
        'SESSION_REPLACED',
        'SNAPSHOT_FAILED',
        'SYSTEM_CHECK_FAILED',
        'SUBMITTED_MANUAL',
        'EVALUATION_QUEUED',
        'EVALUATION_COMPLETED',
        'RESULT_PUBLISHED',
      ]) {
        expect(types, expected).toContain(expected);
      }
      // session bookkeeping is not shown, and a source this deployment has no rows for is absent
      expect(response.body).not.toContain('SESSION_STARTED');
      expect(types).not.toContain('ELIGIBILITY_CHECKED');
      expect(types).not.toContain('ANSWER_SYNCED');
    });

    it('maps the status on the server, with title and description', () => {
      const byType = (type: string) => all.items.filter((item) => item.type === type);
      expect(byType('NETWORK_RECONNECTED')[0]?.status).toBe('RECOVERED');
      expect(byType('NETWORK_DISCONNECTED')[0]?.status).toBe('WARNING');
      expect(byType('LOGIN_SUCCESS')[0]?.status).toBe('SUCCESS');
      expect(byType('LOGIN_FAILED')[0]?.status).toBe('FAILED');
      expect(byType('SNAPSHOT_FAILED')[0]?.status).toBe('FAILED');
      expect(byType('EVALUATION_QUEUED')[0]?.status).toBe('PENDING');
      expect(byType('SYSTEM_CHECK_FAILED')[0]?.status).toBe('FAILED');
      const noFace = byType('PROCTOR_WARNING').find(
        (item) => item.metadata.eventType === 'NO_FACE',
      );
      expect(noFace?.title).toBe('Proctor warning: Face not detected');
      expect(noFace?.metadata.confidence).toBe(0.91);
      const saved = byType('ANSWER_SAVED');
      expect(saved).toHaveLength(2);
      expect(saved.map((item) => item.metadata.questionNumber).sort()).toEqual([1, 2]);
      expect(saved[0]?.description).toMatch(/^Question \d saved/);
      expect(byType('SUBMITTED_MANUAL')[0]?.description).toBe(
        '1 answered, 2 unanswered, 1 marked for review.',
      );
      expect(byType('EXAM_STARTED')[0]?.title).toBe('Exam started');
    });

    it('carries the correlation id where the sources have one', () => {
      const byType = (type: string) => all.items.filter((item) => item.type === type);
      expect(byType('EXAM_STARTED')[0]?.correlationId).toBe('cor_start_1');
      expect(byType('SUBMITTED_MANUAL')[0]?.correlationId).toBe('cor_submit_1');
      expect(byType('LOGIN_SUCCESS')[0]?.correlationId).toBe('cor_login_1');
      expect(byType('NETWORK_DISCONNECTED')[0]?.correlationId).toBe('cor_net_1');
      expect(byType('PROCTOR_WARNING').some((item) => item.correlationId === 'cor_flag_1')).toBe(
        true,
      );
      expect(byType('EXAM_STARTED')[0]).toMatchObject({ source: 'RUNNER', service: 'oes-api' });
      expect(byType('NETWORK_DISCONNECTED')[0]).toMatchObject({
        source: 'PROCTORING',
        service: 'oes-frontend',
      });
    });

    it('never returns answers, keys, storage paths, hashes, addresses or free-form details', () => {
      const body = JSON.stringify(all);
      for (const forbidden of [
        'SECRET-ANSWER-TEXT',
        'SECRET-DETAIL',
        'SECRET-AUDIT',
        'SECRET-ERROR-MESSAGE',
        'private/secret',
        'storage-key',
        'aaaaaaaa',
        '203.0.113.9',
        'example.com',
        'hash-',
        'selected',
        'answer_text',
        'storage_key',
        'password',
        'cookie',
      ]) {
        expect(body, forbidden).not.toContain(forbidden);
      }
      // every metadata value is a scalar
      for (const item of all.items) {
        for (const value of Object.values(item.metadata)) {
          expect(['string', 'number', 'boolean']).toContain(typeof value);
        }
      }
    });

    it('pages with page and limit, and reports the totals', async () => {
      const total = all.pagination.totalItems;
      expect(total).toBe(all.items.length);
      expect(all.pagination).toMatchObject({ page: 1, limit: 50, pageSize: 50, totalPages: 1 });
      const first = data<Timeline>(
        await call('portal', timelineUrl(f.attemptId, '?page=1&limit=5')),
      );
      const second = data<Timeline>(
        await call('portal', timelineUrl(f.attemptId, '?page=2&limit=5')),
      );
      expect(first.items).toHaveLength(5);
      expect(first.pagination).toMatchObject({ page: 1, limit: 5, totalItems: total });
      expect(first.pagination.totalPages).toBe(Math.ceil(total / 5));
      expect(second.items.map((item) => item.id)).toEqual(
        all.items.slice(5, 10).map((item) => item.id),
      );
      const past = data<Timeline>(
        await call('portal', timelineUrl(f.attemptId, '?page=99&limit=5')),
      );
      expect(past.items).toEqual([]);
      expect(past.pagination.totalItems).toBe(total);
    });

    it('filters by event type, from and to, and keeps the totals of the filter', async () => {
      const network = data<Timeline>(
        await call(
          'portal',
          timelineUrl(f.attemptId, '?eventType=NETWORK_DISCONNECTED,NETWORK_RECONNECTED'),
        ),
      );
      expect(network.items.map((item) => item.type)).toEqual([
        'NETWORK_DISCONNECTED',
        'NETWORK_RECONNECTED',
      ]);
      expect(network.pagination.totalItems).toBe(2);
      const from = all.items.find((item) => item.type === 'FULLSCREEN_EXITED')?.occurredAt ?? '';
      const to = all.items.find((item) => item.type === 'SNAPSHOT_FAILED')?.occurredAt ?? '';
      const range = data<Timeline>(
        await call(
          'portal',
          timelineUrl(
            f.attemptId,
            `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
          ),
        ),
      );
      expect(range.items.length).toBeGreaterThan(0);
      for (const item of range.items) {
        expect(Date.parse(item.occurredAt)).toBeGreaterThanOrEqual(Date.parse(from));
        expect(Date.parse(item.occurredAt)).toBeLessThanOrEqual(Date.parse(to));
      }
      const none = data<Timeline>(
        await call('portal', timelineUrl(f.attemptId, '?eventType=EVALUATION_FAILED')),
      );
      expect(none.items).toEqual([]);
      expect(none.pagination.totalItems).toBe(0);
    });

    it('validates the query', async () => {
      for (const query of [
        '?eventType=NOT_A_TYPE',
        '?limit=201',
        '?limit=0',
        '?page=0',
        '?from=yesterday',
        '?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z',
      ]) {
        const response = await call('portal', timelineUrl(f.attemptId, query));
        expect(response.statusCode, query).toBe(400);
        expect(errorOf(response).code).toBe('VALIDATION_FAILED');
      }
    });

    it('returns an attempt that has nothing but its start', async () => {
      const body = data<Timeline>(await call('portal', timelineUrl(f.otherAttemptId)));
      expect(body.items.map((item) => item.type)).toContain('EXAM_STARTED');
      expect(body.attempt.submittedAt).toBeNull();
    });

    it('offers monitoring links only when configured and https', async () => {
      expect(all.links).toBeUndefined();
      const linked = data<Timeline>(
        await call('portal', timelineUrl(f.attemptId, '?limit=1'), withLinks),
      );
      expect(linked.links?.dashboardUrl).toBe('https://grafana.example.com/d/oes-exam-operations');
      expect(linked.links?.logsUrl).toContain('https://logs.example.com/?q=');
      expect(linked.links?.logsUrl).toContain(encodeURIComponent(f.attemptId));
      expect(linked.links?.errorUrl).toContain('https://sentry.example.com/issues/');
      expect(linked.links?.traceUrl).toBeUndefined();
    });
  });

  // ==============================================================================================
  // Audit
  // ==============================================================================================
  describe('audit', () => {
    it('records every lookup, allowed or refused, without the data returned', async () => {
      sink.events.length = 0;
      await call('portal', `${BASE}/students/${f.studentId}/attempts`);
      await call('portal', timelineUrl(f.attemptId, '?page=2&limit=5&eventType=ANSWER_SAVED'));
      await call('portal', timelineUrl(randomUUID()));
      await call('schoolOne', timelineUrl(f.attemptId));
      const support = sink.events.filter((event) => event.action.startsWith('support.'));
      expect(support.map((event) => `${event.action}:${event.outcome}`)).toEqual([
        'support.student-attempts.viewed:success',
        'support.attempt-timeline.viewed:success',
        'support.attempt-timeline.refused:denied',
        'support.attempt-timeline.refused:denied',
      ]);
      expect(support[0]?.resource).toEqual({ type: 'student', id: f.studentId });
      expect(support[1]?.metadata).toMatchObject({ page: 2, limit: 5, eventType: 'ANSWER_SAVED' });
      expect(support[3]?.metadata).toMatchObject({ reason: 'school-admin-off' });
      expect(JSON.stringify(support)).not.toContain('SECRET');
    });
  });

  // ==============================================================================================
  // Large timeline
  // ==============================================================================================
  describe('a timeline of 20,000 events', () => {
    it('answers a page quickly from the database, never loading the history', async () => {
      const student = await createUser(ROLES.STUDENT, schoolOne);
      principals.set('volume', student);
      const exam = await createExam(`Volume exam ${run}`);
      const volumeAttempt = await createAttempt(exam, student.userId, schoolOne, {
        startedMinutesAgo: 240,
        submitted: true,
      });
      const retention = new Date(Date.now() + 30 * 86_400_000);
      await sql`
        insert into proctoring_events
          (organization_id, attempt_id, student_id, event_type, severity, occurred_at, details,
           retention_until, source)
        select ${orgA}, ${volumeAttempt}, ${student.userId},
          (array['TAB_SWITCH','WINDOW_BLUR','FULLSCREEN_EXIT','NETWORK_DISCONNECTED',
                 'NETWORK_RECONNECTED','NO_FACE'])[1 + (i % 6)],
          case when i % 6 in (2, 5) then 'WARNING' else 'INFO' end,
          now() - interval '230 minutes' + (i * interval '0.8 seconds'), '{}'::jsonb, ${retention},
          case when i % 6 = 5 then 'SERVER' else 'CLIENT' end
        from generate_series(1, 15000) as i
      `.execute(database.db);
      await sql`
        insert into login_events (user_id, identifier_type, result, role, remember_me, created_at)
        select ${student.userId}, 'email', 'SUCCESS', 'STUDENT', false,
          now() - interval '300 minutes' + (i * interval '1 second')
        from generate_series(1, 3000) as i
      `.execute(database.db);
      await sql`
        insert into proctoring_snapshots
          (organization_id, attempt_id, captured_at, storage_key, content_type, size_bytes, sha256,
           retention_until, analysis_status)
        select ${orgA}, ${volumeAttempt}, now() - interval '229 minutes' + (i * interval '5 seconds'),
          'k/' || i, 'image/jpeg', 100, ${'b'.repeat(64)}, ${retention}, 'ANALYZED'
        from generate_series(1, 2000) as i
      `.execute(database.db);
      await sql`analyze proctoring_events`.execute(database.db);
      await sql`analyze login_events`.execute(database.db);
      await sql`analyze proctoring_snapshots`.execute(database.db);

      const time = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
        const started = performance.now();
        const result = await work();
        perf[name] = Math.round(performance.now() - started);
        return result;
      };
      const first = await time('page1_limit50', async () =>
        data<Timeline>(await call('portal', timelineUrl(volumeAttempt, '?page=1&limit=50'))),
      );
      expect(first.pagination.totalItems).toBeGreaterThanOrEqual(20_000);
      expect(first.items).toHaveLength(50);
      const deep = await time('page100_limit200', async () =>
        data<Timeline>(await call('portal', timelineUrl(volumeAttempt, '?page=100&limit=200'))),
      );
      expect(deep.items).toHaveLength(200);
      const filtered = await time('filtered_eventType_limit50', async () =>
        data<Timeline>(
          await call('portal', timelineUrl(volumeAttempt, '?eventType=FULLSCREEN_EXITED&limit=50')),
        ),
      );
      expect(filtered.pagination.totalItems).toBeGreaterThan(2000);
      await time('past_the_end', async () =>
        data<Timeline>(await call('portal', timelineUrl(volumeAttempt, '?page=9999&limit=200'))),
      );
      perf.totalEvents = first.pagination.totalItems;
      // generous bound: the point is a few hundred ms, not seconds, with 20,000 events
      expect(perf.page1_limit50).toBeLessThan(5000);
      expect(perf.page100_limit200).toBeLessThan(5000);
    }, 120_000);
  });
});

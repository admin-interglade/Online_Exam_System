import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CacheKeys } from '../../src/common/cache/index.js';
import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { ExamPaperCacheService } from '../../src/modules/exam-paper-cache/index.js';
import { consumeSnapshot, takePaperForAttempt } from '../../src/modules/exam-runner/exam-paper.js';
import { DbTenantSettingsProvider } from '../../src/modules/system-settings/index.js';
import { SystemSettingsService } from '../../src/modules/system-settings/system-settings.service.js';
import type { AuditInput } from '../../src/observability/audit/audit-service.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import { createTestOrganization } from '../helpers/database.js';
import { attachExamQuestions, createRunnerQuestion } from '../helpers/exam-questions.js';
import { fakeCacheService, FakeCacheStore } from '../helpers/fake-cache-store.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * The distributed cache for exams (docs/caching.md) against PostgreSQL: paper pre-warming and
 * readiness, the paper an attempt keeps through cache misses and Redis outages, versioned keys,
 * snapshot immutability, and post-commit invalidation. Redis is an in-memory fake that can be
 * switched to "down". Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const MINUTE = 60_000;

// The worker drains every due exam in the shared test database, other suites' included.
describe.skipIf(!url)('exam paper cache (PostgreSQL)', { timeout: 60_000 }, () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const audits: AuditInput[] = [];
  const store = new FakeCacheStore();
  const { cache } = fakeCacheService(store, { failureThreshold: 1000 });
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let category: string;
  let level: string;

  const prewarm = () =>
    new ExamPaperCacheService({
      db: database.db,
      cache,
      ttl: testConfig().cache.ttlSeconds,
      audit: {
        record: (input) => {
          audits.push(input);
          return Promise.resolve({} as never);
        },
      },
      logger: pino({ level: 'silent' }),
      metrics: new NoopMetricsRecorder(),
      options: { leadMinutes: 60, maxAttempts: 5, batchSize: 2 },
    });

  async function createUser(role: Role, organizationId = orgA): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `pc.${run}.${n}@example.com`,
        mobile: `+918${run}${n}`,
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
          full_name: `Cache Student ${n}`,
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
    const principal: Principal = {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    principals.set(user.id, principal);
    return principal;
  }

  async function templateVersion(sections: { count: number; topics?: string[] }[]) {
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
        name: `Cache template ${run}`,
        category_id: category,
        exam_level_id: level,
        template_type: 'ACTUAL',
        duration_minutes: 45,
        navigation_mode: 'FREE',
        negative_marking_enabled: false,
        negative_marks: null,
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
    for (const [index, section] of sections.entries()) {
      await sql`
        insert into exam_template_sections
          (version_id, position, name, question_count, topics, marks_per_question)
        values (${version.id}, ${index + 1}, ${`Section ${String(index + 1)}`}, ${section.count},
          ${JSON.stringify(section.topics ?? [])}::jsonb, 1)
      `.execute(database.db);
    }
    await sql`
      update exam_template_versions set status = 'PUBLISHED', published_at = now()
      where id = ${version.id}
    `.execute(database.db);
    return version.id;
  }

  async function createExam(
    templateVersionId: string | null,
    startsInMinutes = 30,
    status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED',
  ) {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: category,
        exam_level_id: level,
        code: `PC-${run}-${String(sequence)}`,
        title: `Cache exam ${String(sequence)}`,
        status,
        starts_at: new Date(Date.now() + startsInMinutes * MINUTE),
        ends_at: new Date(Date.now() + (startsInMinutes + 120) * MINUTE),
        duration_minutes: 45,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: status === 'DRAFT' ? null : new Date(),
        cancelled_at: null,
        proctoring_enabled: false,
        template_version_id: templateVersionId,
        pass_marks: null,
      })
      .returning(['id', 'paper_version', 'config_version'])
      .executeTakeFirstOrThrow();
    return row;
  }

  async function register(examId: string, studentId: string) {
    const result = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${studentId}, 'CONFIRMED', now()) returning id
    `.execute(database.db);
    return result.rows[0]?.id ?? '';
  }

  const runOf = (examId: string) =>
    database.db
      .selectFrom('exam_cache_prewarm_runs')
      .selectAll()
      .where('exam_id', '=', examId)
      .executeTakeFirstOrThrow();

  /** Processes due runs until the worker has nothing left (other suites' exams included). */
  async function drain() {
    const service = prewarm();
    // One sweep queues at most 50 exams (other suites' exams may come first): sweep until done.
    while ((await service.schedule()) > 0) {
      /* keep going */
    }
    while (await service.runOnce()) {
      /* keep going */
    }
  }

  const call = (who: Principal | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who.userId } : {}) },
      payload,
    });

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
          code: `PC-${run}`,
          name: `Cache juniors ${run}`,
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
        .values({ organization_id: orgA, code: `L-${run}`, name: 'Level 1', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    for (let i = 0; i < 6; i += 1) {
      await createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category });
    }
    const built = await buildTestApp({
      env,
      cache,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- pre-warming --------------------------------------------------------------------------------

  it('pre-generates, persists and caches one paper per confirmed student, then reports READY', async () => {
    store.failing = false;
    const exam = await createExam(await templateVersion([{ count: 3 }]));
    const students = await Promise.all([1, 2, 3].map(() => createUser(ROLES.STUDENT)));
    for (const student of students) await register(exam.id, student.userId);

    await drain();

    const runRow = await runOf(exam.id);
    expect(runRow).toMatchObject({
      status: 'READY',
      expected_papers: 3,
      generated_papers: 3,
      cached_papers: 3,
      failed_papers: 0,
      failure_reason: null,
    });
    expect(Number(runRow.payload_bytes)).toBeGreaterThan(0);
    const snapshots = await database.db
      .selectFrom('exam_paper_snapshots')
      .select(['id', 'student_id', 'scope', 'source', 'content', 'question_count'])
      .where('exam_id', '=', exam.id)
      .execute();
    expect(snapshots).toHaveLength(3);
    for (const snapshot of snapshots) {
      expect(snapshot).toMatchObject({ scope: 'STUDENT', source: 'PREWARM', question_count: 3 });
      const key = `test:${CacheKeys.examPaperStudent(exam.id, exam.paper_version, snapshot.student_id ?? '', snapshot.id)}`;
      expect(store.data.has(key)).toBe(true);
      // Only what a student may see: no correctness, keys or marks.
      const json = JSON.stringify(snapshot.content);
      expect(json).not.toMatch(/correct|answer_key|answerKey|explanation|marks/i);
      expect(Object.keys(snapshot.content[0]?.options[0] ?? {}).sort()).toEqual([
        'optionId',
        'text',
      ]);
    }
    expect(audits.some((event) => event.action === 'exam-cache.prewarm.ready')).toBe(true);
  });

  it('marks the run INCOMPLETE and alerts when Redis is down, then recovers on retry', async () => {
    const exam = await createExam(await templateVersion([{ count: 2 }]));
    const student = await createUser(ROLES.STUDENT);
    await register(exam.id, student.userId);

    store.failing = true;
    await drain();
    store.failing = false;

    const failed = await runOf(exam.id);
    expect(failed).toMatchObject({
      status: 'INCOMPLETE',
      failure_reason: 'CACHE_UNAVAILABLE',
      expected_papers: 1,
      generated_papers: 1,
      cached_papers: 0,
      failed_papers: 1,
    });
    expect(failed.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
    expect(
      audits.some(
        (event) =>
          event.action === 'exam-cache.prewarm.incomplete' && event.resource.id === exam.id,
      ),
    ).toBe(true);

    await sql`update exam_cache_prewarm_runs set next_attempt_at = now() where id = ${failed.id}`.execute(
      database.db,
    );
    await drain();
    expect(await runOf(exam.id)).toMatchObject({
      status: 'READY',
      cached_papers: 1,
      attempt_count: 2,
    });
    // The paper written in the failed run is reused, not drawn again.
    const count = await database.db
      .selectFrom('exam_paper_snapshots')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('exam_id', '=', exam.id)
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(1);
  });

  it('fails with EXAM_NOT_READY when the question bank cannot fill a paper', async () => {
    const exam = await createExam(await templateVersion([{ count: 2, topics: [`none-${run}`] }]));
    await register(exam.id, (await createUser(ROLES.STUDENT)).userId);
    await drain();
    expect(await runOf(exam.id)).toMatchObject({
      status: 'FAILED',
      failure_reason: 'EXAM_NOT_READY',
    });
  });

  it('ignores exams outside the pre-warm window', async () => {
    const later = await createExam(await templateVersion([{ count: 1 }]), 180);
    await drain();
    const rows = await database.db
      .selectFrom('exam_cache_prewarm_runs')
      .select('id')
      .where('exam_id', '=', later.id)
      .execute();
    expect(rows).toHaveLength(0);
  });

  // --- the paper an attempt uses ----------------------------------------------------------------

  async function startWith(examId: string, student: Principal, paperVersion: number) {
    return withTransaction(database.db, async (trx) => {
      const taken = await takePaperForAttempt(trx, {
        organizationId: orgA,
        examId,
        categoryId: category,
        examLevelId: level,
        templateVersionId: (
          await trx
            .selectFrom('exams')
            .select('template_version_id')
            .where('id', '=', examId)
            .executeTakeFirstOrThrow()
        ).template_version_id,
        studentId: student.userId,
        paperVersion,
      });
      if (!taken) throw new Error('not ready');
      const registrationId = (
        await trx
          .selectFrom('exam_registrations')
          .select('id')
          .where('exam_id', '=', examId)
          .where('student_id', '=', student.userId)
          .executeTakeFirstOrThrow()
      ).id;
      const attempt = await trx
        .insertInto('exam_attempts')
        .values({
          organization_id: orgA,
          school_id: null,
          exam_id: examId,
          student_id: student.userId,
          registration_id: registrationId,
          attempt_number: 1,
          status: 'IN_PROGRESS',
          started_at: new Date(),
          expires_at: new Date(Date.now() + 45 * MINUTE),
          question_order: null,
          ip: null,
          user_agent: null,
          disqualified_reason: null,
          submitted_at: null,
          last_activity_at: null,
          submission_type: null,
          max_resumes: null,
          last_resumed_at: null,
          active_session_id: null,
          forced_reason: null,
          forced_by: null,
          forced_at: null,
          paper_snapshot_id: taken.snapshot.snapshotId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('exam_attempt_questions')
        .values(
          taken.snapshot.questions.map((question) => ({
            attempt_id: attempt.id,
            question_id: question.questionId,
            position: question.position,
            section_position: question.sectionPosition,
            section_name: question.sectionName,
            marks: question.marks,
            negative_marks: question.negativeMarks,
          })),
        )
        .execute();
      if (taken.consume) await consumeSnapshot(trx, taken.snapshot.snapshotId, attempt.id);
      return { attemptId: attempt.id, taken };
    });
  }

  it('starts on the pre-generated paper and serves the same paper through misses and outages', async () => {
    store.failing = false;
    const exam = await createExam(await templateVersion([{ count: 3 }]));
    const student = await createUser(ROLES.STUDENT);
    await register(exam.id, student.userId);
    await drain();
    const pregenerated = await database.db
      .selectFrom('exam_paper_snapshots')
      .select(['id', 'content'])
      .where('exam_id', '=', exam.id)
      .where('student_id', '=', student.userId)
      .executeTakeFirstOrThrow();

    const { attemptId, taken } = await startWith(exam.id, student, exam.paper_version);
    expect(taken).toMatchObject({ consume: true });
    expect(taken.snapshot.snapshotId).toBe(pregenerated.id);
    const consumed = await database.db
      .selectFrom('exam_paper_snapshots')
      .select(['attempt_id', 'consumed_at'])
      .where('id', '=', pregenerated.id)
      .executeTakeFirstOrThrow();
    expect(consumed.attempt_id).toBe(attemptId);
    expect(consumed.consumed_at).not.toBeNull();

    const load = async () => {
      const response = await call(
        student,
        'GET',
        `/api/v1/student/exam-attempts/${attemptId}/questions`,
      );
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{
        data: {
          questions: {
            questionId: string;
            questionText: string;
            options: { optionId: string; text: string }[];
          }[];
        };
      }>().data.questions;
    };
    const expected = pregenerated.content.map((item) => ({
      questionId: item.questionId,
      questionText: item.stem,
      options: item.options.map((option) => option.optionId),
    }));
    const shape = (questions: Awaited<ReturnType<typeof load>>) =>
      questions.map((question) => ({
        questionId: question.questionId,
        questionText: question.questionText,
        options: question.options.map((option) => option.optionId),
      }));

    const hitsBefore = cache.statsSnapshot().categories.exam_paper.hits;
    expect(shape(await load())).toEqual(expected);
    expect(cache.statsSnapshot().categories.exam_paper.hits).toBe(hitsBefore + 1);

    for (const key of [...store.data.keys()]) if (key.includes(':paper:')) store.data.delete(key);
    expect(shape(await load())).toEqual(expected);

    store.failing = true;
    expect(shape(await load())).toEqual(expected);
    store.failing = false;
  });

  it('replaces a pre-generated paper whose questions were edited after it was taken', async () => {
    const exam = await createExam(await templateVersion([{ count: 2 }]));
    const student = await createUser(ROLES.STUDENT);
    await register(exam.id, student.userId);
    await drain();
    const old = await database.db
      .selectFrom('exam_paper_snapshots')
      .select(['id', 'questions'])
      .where('exam_id', '=', exam.id)
      .executeTakeFirstOrThrow();
    const edited = old.questions[0]?.questionId ?? '';
    await sql`update questions set stem = stem || ' (edited)', updated_at = now() + interval '1 second'
              where id = ${edited}`.execute(database.db);

    const { taken } = await startWith(exam.id, student, exam.paper_version);
    expect(taken.snapshot.snapshotId).not.toBe(old.id);
    const retired = await database.db
      .selectFrom('exam_paper_snapshots')
      .select(['consumed_at', 'attempt_id'])
      .where('id', '=', old.id)
      .executeTakeFirstOrThrow();
    expect(retired.consumed_at).not.toBeNull();
    expect(retired.attempt_id).toBeNull();
    await sql`update questions set updated_at = now() - interval '1 day' where id = ${edited}`.execute(
      database.db,
    );
  });

  it('gives every student of a fixed-question exam the one COMMON paper', async () => {
    const exam = await createExam(null);
    const questions = await Promise.all(
      [1, 2].map(() =>
        createRunnerQuestion(database.db, { organizationId: orgA, categoryId: category }),
      ),
    );
    await attachExamQuestions(
      database.db,
      exam.id,
      questions.map((question) => ({ id: question.id })),
    );
    const paperVersion = (
      await database.db
        .selectFrom('exams')
        .select('paper_version')
        .where('id', '=', exam.id)
        .executeTakeFirstOrThrow()
    ).paper_version;
    const [a, b] = await Promise.all([createUser(ROLES.STUDENT), createUser(ROLES.STUDENT)]);
    await register(exam.id, a.userId);
    await register(exam.id, b.userId);
    const first = await startWith(exam.id, a, paperVersion);
    const second = await startWith(exam.id, b, paperVersion);
    expect(first.taken).toMatchObject({ consume: false, snapshot: { scope: 'COMMON' } });
    expect(second.taken.snapshot.snapshotId).toBe(first.taken.snapshot.snapshotId);
  });

  // --- versions and integrity -------------------------------------------------------------------

  it('moves the config and paper versions with the exam (database triggers)', async () => {
    // A draft: published exams lock their template version (an existing trigger).
    const exam = await createExam(await templateVersion([{ count: 1 }]), 30, 'DRAFT');
    const read = () =>
      database.db
        .selectFrom('exams')
        .select(['config_version', 'paper_version'])
        .where('id', '=', exam.id)
        .executeTakeFirstOrThrow();
    await database.db
      .updateTable('exams')
      .set({ title: 'Renamed' })
      .where('id', '=', exam.id)
      .execute();
    expect(await read()).toEqual({
      config_version: exam.config_version + 1,
      paper_version: exam.paper_version,
    });
    await database.db
      .updateTable('exams')
      .set({ template_version_id: await templateVersion([{ count: 2 }]) })
      .where('id', '=', exam.id)
      .execute();
    expect(await read()).toEqual({
      config_version: exam.config_version + 2,
      paper_version: exam.paper_version + 1,
    });
    const question = await createRunnerQuestion(database.db, {
      organizationId: orgA,
      categoryId: category,
    });
    await attachExamQuestions(database.db, exam.id, [{ id: question.id }]);
    expect((await read()).paper_version).toBe(exam.paper_version + 2);
  });

  it('refuses to change a stored paper', async () => {
    const snapshot = await database.db
      .selectFrom('exam_paper_snapshots')
      .select('id')
      .limit(1)
      .executeTakeFirstOrThrow();
    await expect(
      sql`update exam_paper_snapshots set content = '[]'::jsonb where id = ${snapshot.id}`.execute(
        database.db,
      ),
    ).rejects.toThrow(/immutable/);
  });

  // --- admin readiness ----------------------------------------------------------------------------

  it('shows readiness to the organization’s administrators only and queues a run on request', async () => {
    const exam = await createExam(await templateVersion([{ count: 1 }]));
    const admin = await createUser(ROLES.PORTAL_ADMIN);
    const outsider = await createUser(ROLES.PORTAL_ADMIN, orgB);
    const student = await createUser(ROLES.STUDENT);
    const path = `/api/v1/admin/exam-cache/exams/${exam.id}`;

    const before = await call(admin, 'GET', path);
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json<{ data: { status: string } }>().data.status).toBe('NOT_SCHEDULED');
    expect((await call(outsider, 'GET', path)).statusCode).toBe(404);
    expect((await call(student, 'GET', path)).statusCode).toBe(403);
    expect((await call(null, 'GET', path)).statusCode).toBe(401);

    const requested = await call(admin, 'POST', `${path}/prewarm`);
    expect(requested.statusCode, requested.body).toBe(200);
    expect(requested.json<{ data: { status: string } }>().data.status).toBe('PENDING');
    await drain();
    expect((await call(admin, 'GET', path)).json<{ data: { status: string } }>().data.status).toBe(
      'READY',
    );

    const stats = await call(admin, 'GET', '/api/v1/admin/exam-cache/stats');
    expect(stats.statusCode, stats.body).toBe(200);
    expect(stats.json<{ data: { enabled: boolean } }>().data.enabled).toBe(true);
  });

  // --- health, settings, dashboards ---------------------------------------------------------------

  it('reports Redis health on the internal endpoint', async () => {
    const healthy = await call(null, 'GET', '/health/redis');
    expect(healthy.statusCode).toBe(200);
    expect(healthy.json<{ status: string }>().status).toBe('healthy');
    store.failing = true;
    const down = await call(null, 'GET', '/health/redis');
    store.failing = false;
    expect(down.statusCode).toBe(503);
    expect(down.json()).toEqual({ status: 'unhealthy', latencyMs: null });
  });

  it('drops cached tenant settings after a committed change', async () => {
    const admin = await createUser(ROLES.ORGANIZATION_ADMIN);
    const provider = new DbTenantSettingsProvider({
      db: database.db,
      logger: pino({ level: 'silent' }),
      cache,
      cacheTtlSeconds: 300,
    });
    const service = new SystemSettingsService({
      db: database.db,
      audit: { record: () => Promise.resolve({} as never) },
      cache,
    });
    const tenant = { organizationId: orgA, schoolId: null };
    const { z } = await import('zod');
    const key = `cache-test.run-${run}`;
    await expect(provider.get(tenant, key, z.number())).resolves.toBeUndefined();
    const created = await service.create(admin, { key, scope: 'ORGANIZATION', value: 1 });
    await expect(provider.get(tenant, key, z.number())).resolves.toBe(1);
    await service.update(admin, created.id, { value: 2 });
    await expect(provider.get(tenant, key, z.number())).resolves.toBe(2);
  });

  it('caches dashboard widgets per organization', async () => {
    const admin = await createUser(ROLES.PORTAL_ADMIN);
    const response = await call(admin, 'GET', '/api/v1/admin/dashboard/students');
    expect(response.statusCode, response.body).toBe(200);
    expect(
      [...store.data.keys()].some((key) => key.startsWith(`test:dashboard:portal-admin:${orgA}:`)),
    ).toBe(true);
    const again = await call(admin, 'GET', '/api/v1/admin/dashboard/students');
    expect(again.body).toBe(response.body);
  });
});

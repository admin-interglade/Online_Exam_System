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
import { composeAttemptQuestions } from '../../src/modules/exam-runner/exam-runner.composer.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Question bank review (docs/question-bank-api.md) against PostgreSQL: listing, detail, edits,
 * approve / reject, the import's topic and level columns and auto-approval, and the whole admin
 * flow from a CSV import to a student's exam paper. Set TEST_DATABASE_URL to enable. Users are
 * injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const QUESTIONS = '/api/v1/admin/questions';
const IMPORTS = '/api/v1/admin/question-imports';
const TEMPLATES = '/api/v1/admin/exam-templates';
const EVENTS = '/api/v1/admin/exam-events';
const ATTEMPTS = '/api/v1/student/exams';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HEADER =
  'category_code,complexity,question_text,answer_text,answer_type,marks,explanation,image_reference,topic,exam_level_code';

interface Item {
  id: string;
  stemPreview: string;
  reviewStatus: string;
  isActive: boolean;
  topic: string | null;
  examLevel: { id: string; name: string } | null;
  importId: string | null;
  updatedAt: string;
}
interface Detail extends Item {
  stem: string;
  answerKey: Record<string, unknown> | null;
  review: { reviewedBy: { id: string } | null; reviewedAt: string | null; reason: string | null };
  editableFields: string[];
}
interface Page {
  data: Item[];
  meta: { pagination: { totalItems: number } };
}
interface ReviewResult {
  updatedCount: number;
  skippedCount: number;
  results: {
    questionId: string;
    outcome: string;
    reviewStatus: string | null;
    skipReason: string | null;
  }[];
}
interface ImportResult {
  importId: string | null;
  summary: { importedCount: number | null; pendingReviewCount: number | null };
  rows: { rowNumber: number; reviewStatus: string | null; issues: { field: string | null }[] }[];
}
interface Template {
  id: string;
  versionId: string;
  updatedAt: string;
  validation: {
    status: 'PASSED' | 'FAILED';
    publishable: boolean;
    sections: { missingCount: number; availableCount: number }[];
  } | null;
}
interface Event {
  id: string;
  updatedAt: string;
  startsAt: string;
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('question bank review (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; resource?: { id?: string | null } }[];
  let sequence = 0;
  let categoryId: string;
  let categoryCode: string;
  let levelId: string;
  let levelCode: string;

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(role: Role, organizationId: string): Promise<string> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `qb.${run}.${n}@example.com`,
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
    return user.id;
  }

  async function addPrincipal(
    key: string,
    role: Role,
    organizationId: string,
    permissions = permissionsForRole(role),
  ): Promise<string> {
    const userId = await createUser(role, organizationId);
    principals.set(key, {
      userId,
      sessionId: randomUUID(),
      roles: [role],
      permissions,
      // Like a real session: a student carries no tenant scope.
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return userId;
  }

  async function addStudent(key: string): Promise<string> {
    const userId = await addPrincipal(key, ROLES.STUDENT, orgA);
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: userId,
        organization_id: orgA,
        school_id: null,
        school_name_other: 'Test School',
        full_name: `Student ${key} ${run}`,
        date_of_birth: '2015-05-01',
        age_at_registration: 11,
        grade: 5,
        gender: 'FEMALE',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: categoryId,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      })
      .execute();
    return userId;
  }

  /** Questions saved directly, as an import would save them (PENDING_REVIEW by default). */
  async function questions(
    count: number,
    options: { organizationId?: string; status?: string; topic?: string | null } = {},
  ): Promise<string[]> {
    const ids = Array.from({ length: count }, () => randomUUID());
    await database.db
      .insertInto('questions')
      .values(
        ids.map((id, index) => ({
          id,
          organization_id: options.organizationId ?? orgA,
          category_id:
            options.organizationId && options.organizationId !== orgA ? null : categoryId,
          exam_level_id: null,
          type: 'NUMERIC' as const,
          stem: `Bank ${run} ${String((sequence += 1))} ${String(index)}`,
          difficulty: 'MEDIUM' as const,
          topic: options.topic === undefined ? null : options.topic,
          default_marks: 1,
          answer_key: JSON.stringify({ value: 4, answerType: 'INTEGER', text: '4', tolerance: 0 }),
          review_status: (options.status ?? 'PENDING_REVIEW') as 'PENDING_REVIEW',
          metadata: JSON.stringify({ source: 'TEST' }),
        })),
      )
      .execute();
    return ids;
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
  const refused = (response: InjectResponse, status: number, code: string) => {
    expect(response.statusCode, response.body).toBe(status);
    const { error } = response.json<ErrorBody>();
    expect(error.code).toBe(code);
    return error;
  };
  const list = async (who: string, query: string) => {
    const response = await call(who, 'GET', `${QUESTIONS}?${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Page>();
  };
  const detail = async (id: string, who = 'portalA') =>
    data<Detail>(await call(who, 'GET', `${QUESTIONS}/${id}`));
  const review = (who: string | null, body: unknown) =>
    call(who, 'POST', `${QUESTIONS}/review`, body);
  const upload = async (who: string, csv: string, autoApprove?: string) => {
    const form = new FormData();
    form.append('file', new File([Buffer.from(csv)], 'q.csv'));
    if (autoApprove !== undefined) form.append('autoApprove', autoApprove);
    const request = new Request('http://localhost/', { method: 'POST', body: form });
    return app.inject({
      method: 'POST',
      url: IMPORTS,
      headers: {
        origin: ALLOWED_ORIGIN,
        'content-type': request.headers.get('content-type') ?? '',
        'x-test-user': who,
      },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  };
  const csv = (rows: string[]) => [HEADER, ...rows].join('\n');
  const importedIds = async (importId: string) =>
    (
      await database.db
        .selectFrom('question_import_rows')
        .select('question_id')
        .where('import_id', '=', importId)
        .where('question_id', 'is not', null)
        .execute()
    ).map((row) => row.question_id ?? '');
  const statusOf = async (id: string) =>
    await database.db
      .selectFrom('questions')
      .select(['review_status', 'reviewed_by', 'review_reason', 'stem', 'is_active'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  async function draftTemplate(topic: string, count: number): Promise<Template> {
    return data<Template>(
      await call('portalA', 'POST', TEMPLATES, {
        name: `Bank template ${run} ${String((sequence += 1))}`,
        categoryId,
        examLevelId: levelId,
        templateType: 'ACTUAL',
        durationMinutes: 30,
        navigationMode: 'FREE',
        negativeMarking: { enabled: false, marksPerWrongAnswer: null },
        passing: { overallPercentage: 40 },
        progression: { type: 'NONE', value: null },
        sections: [
          {
            name: 'Imported',
            questionCount: count,
            topics: [topic],
            difficultyMix: null,
            marksPerQuestion: 2,
            durationMinutes: null,
            minimumScore: null,
          },
        ],
      }),
      201,
    );
  }
  const validate = async (template: Template) =>
    data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${template.id}/validate`, {
        expectedUpdatedAt: template.updatedAt,
      }),
    );

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    categoryCode = `QB${run}`;
    categoryId = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: categoryCode,
          name: `Bank ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    levelCode = `QBL${run}`;
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: levelCode, name: `Level ${run}`, sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    await addPrincipal('portalA', ROLES.PORTAL_ADMIN, orgA);
    await addPrincipal('orgAdminA', ROLES.ORGANIZATION_ADMIN, orgA);
    await addPrincipal('portalB', ROLES.PORTAL_ADMIN, orgB);
    await addPrincipal('schoolAdminA', ROLES.SCHOOL_ADMIN, orgA);
    await addPrincipal('studentA', ROLES.STUDENT, orgA);
    // A Portal Admin whose grants lack `questions:review` (e.g. a narrowed custom role).
    await addPrincipal(
      'noReview',
      ROLES.PORTAL_ADMIN,
      orgA,
      permissionsForRole(ROLES.PORTAL_ADMIN).filter((code) => code !== 'questions:review'),
    );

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
    await sql`delete from system_settings where organization_id = ${orgA}`.execute(database.db);
    await app.close();
    await database.close();
  });

  // --- access -----------------------------------------------------------------------------------

  it('is for Portal and Organization Admins; reviewing needs questions:review', async () => {
    const [id = ''] = await questions(1);
    expect((await call(null, 'GET', QUESTIONS)).statusCode).toBe(401);
    expect((await call('studentA', 'GET', QUESTIONS)).statusCode).toBe(403);
    expect((await call('schoolAdminA', 'GET', QUESTIONS)).statusCode).toBe(403);
    expect((await call('orgAdminA', 'GET', QUESTIONS)).statusCode).toBe(200);
    expect((await call('portalA', 'GET', `${QUESTIONS}/options`)).statusCode).toBe(200);
    expect((await review(null, { questionIds: [id], decision: 'APPROVE' })).statusCode).toBe(401);
    refused(await review('noReview', { questionIds: [id], decision: 'APPROVE' }), 403, 'FORBIDDEN');
    refused(
      await review('schoolAdminA', { questionIds: [id], decision: 'APPROVE' }),
      403,
      'FORBIDDEN',
    );
    expect((await statusOf(id)).review_status).toBe('PENDING_REVIEW');
  });

  it('hides other organizations’ questions (404 by id, NOT_FOUND in a review batch)', async () => {
    const [foreign = ''] = await questions(1, { organizationId: orgB });
    refused(await call('portalA', 'GET', `${QUESTIONS}/${foreign}`), 404, 'NOT_FOUND');
    refused(
      await call('portalA', 'PATCH', `${QUESTIONS}/${foreign}`, {
        isActive: false,
        expectedUpdatedAt: new Date().toISOString(),
      }),
      404,
      'NOT_FOUND',
    );
    const result = data<ReviewResult>(
      await review('portalA', { questionIds: [foreign], decision: 'APPROVE' }),
    );
    expect(result).toMatchObject({ updatedCount: 0, skippedCount: 1 });
    expect(result.results[0]).toMatchObject({ outcome: 'SKIPPED', skipReason: 'NOT_FOUND' });
    expect((await statusOf(foreign)).review_status).toBe('PENDING_REVIEW');
    const own = await list('portalB', `q=${encodeURIComponent(`Bank ${run}`)}`);
    expect(own.data.every((item) => item.id === foreign)).toBe(true);
  });

  // --- list, options, detail --------------------------------------------------------------------

  it('lists with filters and reports options and counts', async () => {
    const topic = `Filter ${run}`;
    const pending = await questions(2, { topic });
    const approved = await questions(1, { topic: topic.toUpperCase(), status: 'APPROVED' });
    const byTopic = await list(
      'portalA',
      `topic=${encodeURIComponent(` ${topic.toLowerCase()} `)}`,
    );
    expect(byTopic.data.map((item) => item.id).sort()).toEqual([...pending, ...approved].sort());
    const waiting = await list(
      'portalA',
      `topic=${encodeURIComponent(topic)}&reviewStatus=PENDING_REVIEW&categoryId=${categoryId}&pageSize=1`,
    );
    expect(waiting.meta.pagination.totalItems).toBe(2);
    expect(waiting.data).toHaveLength(1);
    expect(
      (await list('portalA', `topic=${encodeURIComponent(topic)}&usableAtLevelId=${levelId}`)).meta
        .pagination.totalItems,
    ).toBe(3);
    expect(
      (await list('portalA', `topic=${encodeURIComponent(topic)}&examLevelId=${levelId}`)).meta
        .pagination.totalItems,
    ).toBe(0);
    expect((await call('portalA', 'GET', `${QUESTIONS}?reviewStatus=MAYBE`)).statusCode).toBe(400);
    expect(
      (await call('portalA', 'GET', `${QUESTIONS}?q=${encodeURIComponent('100%_')}`)).statusCode,
    ).toBe(200);

    const options = data<{
      topics: string[];
      statusCounts: Record<string, number>;
      categories: { id: string }[];
    }>(await call('portalA', 'GET', `${QUESTIONS}/options`));
    expect(
      options.topics.filter((item) => item.toLowerCase() === topic.toLowerCase()),
    ).toHaveLength(1);
    expect(options.statusCounts.PENDING_REVIEW).toBeGreaterThanOrEqual(2);
    expect(options.categories.map((item) => item.id)).toContain(categoryId);
  });

  it('shows one question with its answer key and what can still change', async () => {
    const [id = ''] = await questions(1);
    const question = await detail(id);
    expect(question).toMatchObject({ id, reviewStatus: 'PENDING_REVIEW', isActive: true });
    expect(question.answerKey).toMatchObject({ value: 4 });
    expect(question.editableFields).toContain('stem');
    expect(question.review).toEqual({ reviewedBy: null, reviewedAt: null, reason: null });
  });

  // --- review -----------------------------------------------------------------------------------

  it('approves and rejects in bulk with per-question outcomes and audit events', async () => {
    const [a = '', b = '', c = ''] = await questions(3);
    const approved = data<ReviewResult>(
      await review('portalA', { questionIds: [a, b], decision: 'APPROVE' }),
    );
    expect(approved).toMatchObject({ updatedCount: 2, skippedCount: 0 });
    const reviewer = principals.get('portalA')?.userId;
    expect(await statusOf(a)).toMatchObject({ review_status: 'APPROVED', reviewed_by: reviewer });
    expect(
      auditEvents.filter(
        (event) =>
          event.action === 'question-bank.question.approved' &&
          [a, b].includes(event.resource?.id ?? ''),
      ),
    ).toHaveLength(2);

    // A reason is required to reject.
    refused(
      await review('portalA', { questionIds: [c], decision: 'REJECT' }),
      400,
      'VALIDATION_FAILED',
    );
    const rejected = data<ReviewResult>(
      await review('portalA', {
        questionIds: [a, c],
        decision: 'REJECT',
        reason: 'Answer is wrong',
      }),
    );
    expect(rejected).toMatchObject({ updatedCount: 1, skippedCount: 1 });
    expect(rejected.results.find((item) => item.questionId === a)).toMatchObject({
      outcome: 'SKIPPED',
      skipReason: 'APPROVED_LOCKED',
      reviewStatus: 'APPROVED',
    });
    expect(await statusOf(c)).toMatchObject({
      review_status: 'REJECTED',
      review_reason: 'Answer is wrong',
    });
    expect(
      auditEvents.some(
        (event) => event.action === 'question-bank.question.rejected' && event.resource?.id === c,
      ),
    ).toBe(true);

    // Rejected → approved is allowed; approving again is skipped.
    const again = data<ReviewResult>(
      await review('portalA', { questionIds: [c, b], decision: 'APPROVE' }),
    );
    expect(again.results.map((item) => item.skipReason)).toEqual([null, 'ALREADY_APPROVED']);
    refused(
      await review('portalA', { questionIds: [], decision: 'APPROVE' }),
      400,
      'VALIDATION_FAILED',
    );
    refused(
      await review('portalA', { questionIds: [a, a], decision: 'APPROVE' }),
      400,
      'VALIDATION_FAILED',
    );
  });

  // --- edits ------------------------------------------------------------------------------------

  it('edits a pending question, refuses stale writes and locks approved ones', async () => {
    const [id = ''] = await questions(1);
    const before = await detail(id);
    const edited = data<Detail>(
      await call('portalA', 'PATCH', `${QUESTIONS}/${id}`, {
        stem: 'What is 2 + 2, exactly?',
        topic: 'Arithmetic',
        examLevelId: levelId,
        marks: 2.5,
        expectedUpdatedAt: before.updatedAt,
      }),
    );
    expect(edited).toMatchObject({ stem: 'What is 2 + 2, exactly?', topic: 'Arithmetic' });
    expect(edited.examLevel?.id).toBe(levelId);
    expect(
      auditEvents.some(
        (event) => event.action === 'question-bank.question.updated' && event.resource?.id === id,
      ),
    ).toBe(true);

    // The value read before the edit is now stale.
    refused(
      await call('portalA', 'PATCH', `${QUESTIONS}/${id}`, {
        topic: 'Other',
        expectedUpdatedAt: before.updatedAt,
      }),
      409,
      'CONFLICT',
    );
    refused(
      await call('portalA', 'PATCH', `${QUESTIONS}/${id}`, {
        examLevelId: randomUUID(),
        expectedUpdatedAt: edited.updatedAt,
      }),
      400,
      'VALIDATION_FAILED',
    );

    data<ReviewResult>(await review('portalA', { questionIds: [id], decision: 'APPROVE' }));
    const approved = await detail(id);
    expect(approved.editableFields).toEqual(['isActive']);
    refused(
      await call('portalA', 'PATCH', `${QUESTIONS}/${id}`, {
        stem: 'Changed after approval',
        expectedUpdatedAt: approved.updatedAt,
      }),
      409,
      'QUESTION_REVIEW_LOCKED',
    );
    const deactivated = data<Detail>(
      await call('portalA', 'PATCH', `${QUESTIONS}/${id}`, {
        isActive: false,
        expectedUpdatedAt: approved.updatedAt,
      }),
    );
    expect(deactivated.isActive).toBe(false);
    expect((await statusOf(id)).stem).toBe('What is 2 + 2, exactly?');
  });

  // --- import -----------------------------------------------------------------------------------

  it('imports topic and level, and auto-approves only with the permission and the setting', async () => {
    const row = (text: string, level = levelCode) =>
      `${categoryCode},EASY,${text} ${run},4,INTEGER,1,,,Imported ${run},${level}`;
    const pending = data<ImportResult>(
      await upload('portalA', csv([row('Topic level one'), row('Bad level', 'NOPE')])),
      201,
    );
    expect(pending.summary).toMatchObject({ importedCount: 1, pendingReviewCount: 1 });
    expect(pending.rows[1]?.issues.map((issue) => issue.field)).toEqual(['exam_level']);
    const [saved = ''] = await importedIds(pending.importId ?? '');
    const question = await detail(saved);
    expect(question).toMatchObject({ topic: `Imported ${run}`, reviewStatus: 'PENDING_REVIEW' });
    expect(question.examLevel?.id).toBe(levelId);
    const byImport = await list('portalA', `importId=${pending.importId ?? ''}`);
    expect(byImport.data.map((item) => item.id)).toEqual([saved]);

    // Setting off: refused, nothing saved.
    refused(await upload('portalA', csv([row('Auto one')]), 'true'), 403, 'FORBIDDEN');
    // Setting on but no questions:review: refused.
    await sql`
      insert into system_settings (scope, organization_id, key, value)
      values ('ORGANIZATION', ${orgA}, 'questions.import-auto-approve', 'true'::jsonb)
    `.execute(database.db);
    refused(await upload('noReview', csv([row('Auto two')]), 'true'), 403, 'FORBIDDEN');
    const auto = data<ImportResult>(await upload('portalA', csv([row('Auto three')]), 'true'), 201);
    expect(auto.summary).toMatchObject({ importedCount: 1, pendingReviewCount: 0 });
    expect(auto.rows[0]?.reviewStatus).toBe('APPROVED');
    const [autoId = ''] = await importedIds(auto.importId ?? '');
    expect(await statusOf(autoId)).toMatchObject({
      review_status: 'APPROVED',
      reviewed_by: principals.get('portalA')?.userId,
    });
    // autoApprove=false keeps the normal review step even with the setting on.
    const normal = data<ImportResult>(
      await upload('portalA', csv([row('Auto four')]), 'false'),
      201,
    );
    expect(normal.summary.pendingReviewCount).toBe(1);
    await sql`
      delete from system_settings where organization_id = ${orgA} and key = 'questions.import-auto-approve'
    `.execute(database.db);
  });

  // --- the gap this module closes ---------------------------------------------------------------

  it('before approval, templates report a shortfall and papers cannot be composed', async () => {
    const topic = `Gate ${run}`;
    const ids = await questions(3, { topic });
    const template = await draftTemplate(topic, 3);
    const failed = await validate(template);
    expect(failed.validation).toMatchObject({ status: 'FAILED', publishable: false });
    expect(failed.validation?.sections[0]).toMatchObject({ availableCount: 0, missingCount: 3 });
    const composeInput = {
      organizationId: orgA,
      examId: randomUUID(),
      categoryId,
      examLevelId: levelId,
      templateVersionId: template.versionId,
    };
    expect(await composeAttemptQuestions(database.db, composeInput)).toBeNull();

    data<ReviewResult>(await review('portalA', { questionIds: ids, decision: 'APPROVE' }));
    const passed = await validate(failed);
    expect(passed.validation).toMatchObject({ status: 'PASSED', publishable: true });
    const composed = await composeAttemptQuestions(database.db, composeInput);
    expect(composed?.map((question) => question.questionId).sort()).toEqual([...ids].sort());
  });

  it('runs the whole flow: import → approve → template → schedule → assign → student starts', async () => {
    // 1. Import a CSV (saved as PENDING_REVIEW).
    const topic = `Flow ${run}`;
    const rows = Array.from(
      { length: 4 },
      (_, index) =>
        `${categoryCode},MEDIUM,Flow question ${String(index)} ${run},${String(index + 1)},INTEGER,1,,,${topic},`,
    );
    const imported = data<ImportResult>(await upload('portalA', csv(rows)), 201);
    expect(imported.summary).toMatchObject({ importedCount: 4, pendingReviewCount: 4 });
    const questionIds = await importedIds(imported.importId ?? '');
    expect(questionIds).toHaveLength(4);

    // 2. Review queue → approve.
    const queue = await list(
      'portalA',
      `importId=${imported.importId ?? ''}&reviewStatus=PENDING_REVIEW`,
    );
    expect(queue.meta.pagination.totalItems).toBe(4);
    const approved = data<ReviewResult>(
      await review('portalA', {
        questionIds: queue.data.map((item) => item.id),
        decision: 'APPROVE',
      }),
    );
    expect(approved.updatedCount).toBe(4);

    // 3. Template: validate (PASSED) and publish.
    const template = await draftTemplate(topic, 3);
    const validated = await validate(template);
    expect(validated.validation?.status).toBe('PASSED');
    const published = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${template.id}/publish`, {
        expectedUpdatedAt: validated.updatedAt,
      }),
    );

    // 4. Event with a slot, scheduled.
    const iso = (offset: number) => new Date(Date.now() + offset).toISOString();
    const draft = data<Event>(
      await call('portalA', 'POST', EVENTS, {
        name: `Flow event ${run}`,
        templateVersionId: published.versionId,
        categoryId,
        examLevelId: levelId,
        startsAt: iso(10 * DAY),
        endsAt: iso(10 * DAY + 9 * HOUR),
        registrationOpensAt: null,
        registrationClosesAt: iso(5 * DAY),
        allocationMode: 'ADMIN_ASSIGNED',
      }),
      201,
    );
    const slot = data<{ id: string }>(
      await call('portalA', 'POST', `${EVENTS}/${draft.id}/slots`, {
        label: 'Morning',
        startsAt: draft.startsAt,
        endsAt: new Date(new Date(draft.startsAt).getTime() + 3 * HOUR).toISOString(),
        capacity: 10,
      }),
      201,
    );
    const current = data<Event>(await call('portalA', 'GET', `${EVENTS}/${draft.id}`));
    data<Event>(
      await call('portalA', 'POST', `${EVENTS}/${draft.id}/schedule`, {
        expectedUpdatedAt: current.updatedAt,
      }),
    );

    // 5. A student who paid the registration fee is assigned.
    const studentId = await addStudent('flowStudent');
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
        idempotency_key: `qb-${randomUUID()}`,
        paid_at: new Date(),
      })
      .execute();
    data(
      await call('portalA', 'POST', `${EVENTS}/${draft.id}/slots/${slot.id}/assignments`, {
        studentIds: [studentId],
      }),
    );

    // 6. Exam day: move the event and its slot to now (registration already closed).
    await sql`
      update exams set starts_at = now() - interval '10 minutes', ends_at = now() + interval '3 hours',
        registration_closes_at = now() - interval '1 day'
      where id = ${draft.id}
    `.execute(database.db);
    await sql`
      update exam_slots set starts_at = now() - interval '10 minutes', ends_at = now() + interval '3 hours'
      where id = ${slot.id}
    `.execute(database.db);

    // 7. The student accepts the consent and starts: the paper comes from the imported questions.
    data(
      await call('flowStudent', 'POST', `${ATTEMPTS}/${draft.id}/consent`, {
        consentAccepted: true,
      }),
    );
    const started = data<{ attemptId: string }>(
      await call('flowStudent', 'POST', `${ATTEMPTS}/${draft.id}/start`, {
        consentConfirmed: true,
      }),
    );
    const paper = await database.db
      .selectFrom('exam_attempt_questions')
      .select('question_id')
      .where('attempt_id', '=', started.attemptId)
      .execute();
    expect(paper).toHaveLength(3);
    for (const row of paper) expect(questionIds).toContain(row.question_id);
  });
});

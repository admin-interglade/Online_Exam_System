import { randomUUID } from 'node:crypto';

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
 * Exam templates (ADR 0020) against PostgreSQL: drafts, question bank validation, publishing,
 * version locking and new versions. Set TEST_DATABASE_URL to enable. Admins are injected with
 * an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const TEMPLATES = '/api/v1/admin/exam-templates';

interface Template {
  id: string;
  version: number;
  status: 'DRAFT' | 'PUBLISHED';
  latestVersion: number;
  publishedVersion: number | null;
  name: string;
  templateType: string;
  durationMinutes: number;
  sections: { position: number; name: string; questionCount: number; topics: string[] }[];
  totalQuestions: number;
  totalMarks: number;
  resumePolicy: {
    enabled: boolean;
    maxResumes: number;
    allowNewTabResume: boolean;
    allowBrowserRestart: boolean;
    timerContinuesWhileOffline: boolean;
  } | null;
  proctoringPolicy: {
    enabled: boolean;
    maxViolations: number;
    flagAfter: number;
    action: string;
  } | null;
  scoringConfig: {
    scorePrecision: number;
    percentagePrecision: number;
    allowNegativeScores: boolean;
    multipleChoice: string | null;
    sectionMinimumPercentage: number | null;
    tieBreakers: string[];
    qualification: { nextLevel: string | null };
    sections: { position: number; marksPerQuestion?: number; negativeMarks?: number }[];
  } | null;
  validation: {
    status: 'PASSED' | 'FAILED';
    publishable: boolean;
    sections: {
      position: number;
      name: string;
      requiredCount: number;
      availableCount: number;
      missingCount: number;
      shortfalls: { difficulty: string | null; topics: string[]; missing: number }[];
    }[];
    errors: { field: string | null; message: string }[];
  } | null;
  publishedAt: string | null;
  updatedAt: string;
  versions: { version: number; status: string }[];
  allowedActions: { edit: boolean; validate: boolean; publish: boolean; createVersion: boolean };
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('exam templates API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string }[];
  const audited = (action: string) => auditEvents.some((event) => event.action === action);
  let sequence = 0;
  let categoryId: string;
  let levelId: string;
  let level2Id: string;

  async function createUser(role: Role, organizationId: string): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `et.${run}.${n}@example.com`,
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
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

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

  const section = (overrides: Record<string, unknown> = {}) => ({
    name: 'Section',
    questionCount: 5,
    topics: [],
    difficultyMix: null,
    marksPerQuestion: 1,
    durationMinutes: null,
    minimumScore: null,
    ...overrides,
  });
  const configuration = (overrides: Record<string, unknown> = {}) => ({
    name: `Template ${run} ${String((sequence += 1))}`,
    categoryId,
    examLevelId: levelId,
    templateType: 'ACTUAL',
    durationMinutes: 60,
    navigationMode: 'FREE',
    negativeMarking: { enabled: false, marksPerWrongAnswer: null },
    passing: { overallPercentage: 40 },
    progression: { type: 'NONE', value: null },
    sections: [section()],
    ...overrides,
  });
  const create = async (overrides: Record<string, unknown> = {}) =>
    data<Template>(await call('portalA', 'POST', TEMPLATES, configuration(overrides)), 201);
  const act = (template: Template, action: 'validate' | 'publish') =>
    call('portalA', 'POST', `${TEMPLATES}/${template.id}/${action}`, {
      expectedUpdatedAt: template.updatedAt,
    });

  async function addQuestions(
    count: number,
    values: {
      topic?: string | null;
      difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
      reviewStatus?: 'APPROVED' | 'PENDING_REVIEW' | 'DRAFT' | 'REJECTED';
      active?: boolean;
      organizationId?: string;
      category?: string | null;
    } = {},
  ): Promise<void> {
    await database.db
      .insertInto('questions')
      .values(
        Array.from({ length: count }, (_, index) => ({
          id: randomUUID(),
          organization_id: values.organizationId ?? orgA,
          category_id: values.category === undefined ? categoryId : values.category,
          exam_level_id: null,
          type: 'NUMERIC' as const,
          stem: `Question ${run} ${String((sequence += 1))} ${String(index)}`,
          difficulty: values.difficulty ?? 'MEDIUM',
          topic: values.topic ?? null,
          default_marks: 1,
          review_status: values.reviewStatus ?? 'APPROVED',
          is_active: values.active ?? true,
        })),
      )
      .execute();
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
          code: `ET-${run}`,
          name: `Juniors ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const level = async (code: string, name: string, levelSequence: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({ organization_id: orgA, code, name, sequence: levelSequence })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    levelId = await level(`L1-${run}`, 'Level 1', 1);
    level2Id = await level(`L2-${run}`, 'Level 2', 2);

    principals.set('portalA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('portalB', await createUser(ROLES.PORTAL_ADMIN, orgB));
    principals.set('studentA', await createUser(ROLES.STUDENT, orgA));
    principals.set('schoolAdminA', await createUser(ROLES.SCHOOL_ADMIN, orgA));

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

  it('needs a session and a central admin role', async () => {
    expect((await call(null, 'GET', TEMPLATES)).statusCode).toBe(401);
    expect((await call('studentA', 'GET', TEMPLATES)).statusCode).toBe(403);
    expect((await call('schoolAdminA', 'GET', TEMPLATES)).statusCode).toBe(403);
    expect((await call('schoolAdminA', 'POST', TEMPLATES, configuration())).statusCode).toBe(403);
    expect((await call('portalA', 'GET', TEMPLATES)).statusCode).toBe(200);
  });

  it('offers categories, levels and the Level 1 default of 7 sections with 5 questions', async () => {
    await addQuestions(1, { topic: 'Fractions' });
    const options = data<{
      categories: { id: string }[];
      levels: { id: string; sequence: number }[];
      topics: string[];
      defaults: { examLevelId: string; sectionCount: number; questionsPerSection: number }[];
    }>(await call('portalA', 'GET', `${TEMPLATES}/options`));
    expect(options.categories.map((item) => item.id)).toContain(categoryId);
    expect(options.levels.map((item) => item.id)).toEqual([levelId, level2Id]);
    expect(options.topics).toContain('Fractions');
    expect(options.defaults).toEqual([
      { examLevelId: levelId, sectionCount: 7, questionsPerSection: 5 },
    ]);
  });

  it('creates a draft version 1 and lists it with filters', async () => {
    const created = await create({
      name: `Level One ${run}`,
      sections: Array.from({ length: 7 }, (_, index) =>
        section({ name: `Section ${String(index + 1)}`, marksPerQuestion: 2 }),
      ),
    });
    expect(created).toMatchObject({
      version: 1,
      status: 'DRAFT',
      latestVersion: 1,
      publishedVersion: null,
      totalQuestions: 35,
      totalMarks: 70,
      validation: null,
      publishedAt: null,
      allowedActions: { edit: true, validate: true, publish: true, createVersion: false },
    });
    expect(created.sections.map((item) => item.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(audited('exam-templates.template.created')).toBe(true);

    const query = `q=level%20one%20${run}&categoryId=${categoryId}&examLevelId=${levelId}&templateType=ACTUAL&status=DRAFT`;
    const listed = data<{ id: string; totalQuestions: number; sectionCount: number }[]>(
      await call('portalA', 'GET', `${TEMPLATES}?${query}`),
    );
    expect(listed).toEqual([
      expect.objectContaining({ id: created.id, totalQuestions: 35, sectionCount: 7 }),
    ]);
    const none = await call(
      'portalA',
      'GET',
      `${TEMPLATES}?q=level%20one%20${run}&status=PUBLISHED`,
    );
    expect(data<unknown[]>(none)).toEqual([]);
  });

  it('rejects an inconsistent configuration with the field at fault', async () => {
    const mix = await call(
      'portalA',
      'POST',
      TEMPLATES,
      configuration({ sections: [section({ difficultyMix: { easy: 1, medium: 1, hard: 1 } })] }),
    );
    expect(mix.statusCode).toBe(400);
    expect(errorOf(mix).details?.map((detail) => detail.field)).toEqual([
      'sections.0.difficultyMix',
    ]);

    const unknown = await call(
      'portalA',
      'POST',
      TEMPLATES,
      configuration({ categoryId: randomUUID(), durationMinutes: 0 }),
    );
    expect(unknown.statusCode).toBe(400);

    const penalty = await call(
      'portalA',
      'POST',
      TEMPLATES,
      configuration({ negativeMarking: { enabled: true, marksPerWrongAnswer: null } }),
    );
    expect(errorOf(penalty).details?.[0]?.field).toBe('negativeMarking.marksPerWrongAnswer');

    const extra = await call('portalA', 'POST', TEMPLATES, {
      ...configuration(),
      status: 'PUBLISHED',
    });
    expect(extra.statusCode).toBe(400);
  });

  it('saves a draft, refuses a stale save and hides other organizations’ templates', async () => {
    const created = await create();
    const body = {
      ...configuration({ name: `Renamed ${run}` }),
      expectedUpdatedAt: created.updatedAt,
    };
    const saved = data<Template>(await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, body));
    expect(saved.name).toBe(`Renamed ${run}`);

    const stale = await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, body);
    expect(stale.statusCode).toBe(409);
    expect(errorOf(stale).code).toBe('CONFLICT');

    expect((await call('portalB', 'GET', `${TEMPLATES}/${created.id}`)).statusCode).toBe(404);
    expect((await call('portalB', 'PUT', `${TEMPLATES}/${created.id}`, body)).statusCode).toBe(404);
    expect((await call('portalA', 'GET', `${TEMPLATES}/${randomUUID()}`)).statusCode).toBe(404);
  });

  it('reports the shortfall of approved questions and refuses to publish', async () => {
    const topic = `Geometry ${run}`;
    await addQuestions(3, { topic, difficulty: 'HARD' });
    // None of these may be counted: not approved, archived, or another organization's.
    await addQuestions(4, { topic, difficulty: 'HARD', reviewStatus: 'PENDING_REVIEW' });
    await addQuestions(4, { topic, difficulty: 'HARD', active: false });
    await addQuestions(4, { topic, difficulty: 'HARD', organizationId: orgB, category: null });

    const created = await create({
      sections: [
        section({
          name: 'Geometry',
          topics: [topic],
          difficultyMix: { easy: 0, medium: 0, hard: 5 },
        }),
      ],
    });
    const validated = data<Template>(await act(created, 'validate'));
    expect(validated.status).toBe('DRAFT');
    expect(validated.validation).toMatchObject({ status: 'FAILED', publishable: false });
    expect(validated.validation?.sections).toEqual([
      {
        position: 1,
        name: 'Geometry',
        requiredCount: 5,
        availableCount: 3,
        missingCount: 2,
        shortfalls: [
          { difficulty: 'HARD', topics: [topic], required: 5, available: 3, missing: 2 },
        ],
      },
    ]);

    const refused = await act(validated, 'publish');
    expect(refused.statusCode).toBe(422);
    expect(errorOf(refused).code).toBe('EXAM_TEMPLATE_NOT_PUBLISHABLE');
    expect(errorOf(refused).details?.[0]?.field).toBe('sections.0.questionCount');
    const after = data<Template>(await call('portalA', 'GET', `${TEMPLATES}/${created.id}`));
    expect(after).toMatchObject({ status: 'DRAFT', publishedVersion: null });
    expect(after.validation?.status).toBe('FAILED');

    // A save discards the stored validation: it no longer describes the configuration.
    const saved = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ name: after.name }),
        expectedUpdatedAt: after.updatedAt,
      }),
    );
    expect(saved.validation).toBeNull();
  });

  it('needs passing criteria to publish an actual exam', async () => {
    await addQuestions(5, { topic: `Criteria ${run}` });
    const created = await create({
      passing: { overallPercentage: null },
      sections: [section({ topics: [`Criteria ${run}`] })],
    });
    const validated = data<Template>(await act(created, 'validate'));
    expect(validated.validation?.status).toBe('FAILED');
    expect(validated.validation?.errors.map((item) => item.field)).toEqual([
      'passing.overallPercentage',
    ]);
    expect(validated.validation?.sections[0]?.missingCount).toBe(0);
  });

  it('publishes after a successful check, locks the version and versions further changes', async () => {
    const topic = `Algebra ${run}`;
    await addQuestions(6, { topic, difficulty: 'EASY' });
    const created = await create({
      name: `Publishable ${run}`,
      sections: [section({ name: 'Algebra', topics: [topic.toUpperCase()] })],
      progression: { type: 'PERCENTILE', value: 90 },
    });

    // Publishing checks the question bank itself; no earlier validation is needed or trusted.
    const published = data<Template>(await act(created, 'publish'));
    expect(published).toMatchObject({
      version: 1,
      status: 'PUBLISHED',
      publishedVersion: 1,
      allowedActions: { edit: false, validate: false, publish: false, createVersion: true },
    });
    expect(published.publishedAt).not.toBeNull();
    expect(published.validation?.status).toBe('PASSED');
    expect(audited('exam-templates.template.published')).toBe(true);

    const body = { ...configuration(), expectedUpdatedAt: published.updatedAt };
    for (const [method, path, payload] of [
      ['PUT', '', body],
      ['POST', '/validate', { expectedUpdatedAt: published.updatedAt }],
      ['POST', '/publish', { expectedUpdatedAt: published.updatedAt }],
    ] as const) {
      const locked = await call('portalA', method, `${TEMPLATES}/${created.id}${path}`, payload);
      expect(locked.statusCode, path).toBe(409);
      expect(errorOf(locked).code).toBe('EXAM_TEMPLATE_LOCKED');
    }
    // The database refuses a direct change too.
    await expect(
      database.db
        .updateTable('exam_template_versions')
        .set({ name: 'Changed behind the API' })
        .where('template_id', '=', created.id)
        .execute(),
    ).rejects.toThrow(/published and cannot be changed/);
    await expect(
      database.db
        .deleteFrom('exam_template_sections')
        .where(
          'version_id',
          'in',
          database.db
            .selectFrom('exam_template_versions')
            .select('id')
            .where('template_id', '=', created.id),
        )
        .execute(),
    ).rejects.toThrow(/published and cannot be changed/);

    const draft = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${created.id}/versions`),
      201,
    );
    expect(draft).toMatchObject({
      version: 2,
      status: 'DRAFT',
      latestVersion: 2,
      publishedVersion: 1,
      name: `Publishable ${run}`,
      validation: null,
    });
    expect(draft.sections.map((item) => item.name)).toEqual(['Algebra']);
    expect(draft.versions.map((item) => [item.version, item.status])).toEqual([
      [2, 'DRAFT'],
      [1, 'PUBLISHED'],
    ]);
    expect(audited('exam-templates.version.created')).toBe(true);
    const second = await call('portalA', 'POST', `${TEMPLATES}/${created.id}/versions`);
    expect(second.statusCode).toBe(409);

    const edited = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({
          name: `Publishable ${run} v2`,
          durationMinutes: 90,
          sections: [section({ name: 'Algebra', topics: [topic], questionCount: 6 })],
        }),
        expectedUpdatedAt: draft.updatedAt,
      }),
    );
    const republished = data<Template>(await act(edited, 'publish'));
    expect(republished).toMatchObject({ version: 2, status: 'PUBLISHED', publishedVersion: 2 });

    // Version 1 is still there, unchanged, for the exams that use it.
    const first = data<Template>(
      await call('portalA', 'GET', `${TEMPLATES}/${created.id}?version=1`),
    );
    expect(first).toMatchObject({
      version: 1,
      status: 'PUBLISHED',
      name: `Publishable ${run}`,
      durationMinutes: 60,
      totalQuestions: 5,
      allowedActions: { edit: false, createVersion: false },
    });
    expect(first.publishedAt).toBe(published.publishedAt);
    expect((await call('portalA', 'GET', `${TEMPLATES}/${created.id}?version=9`)).statusCode).toBe(
      404,
    );
  });

  it('does not let two sections count the same questions', async () => {
    const topic = `Shared ${run}`;
    await addQuestions(6, { topic });
    const created = await create({
      examLevelId: level2Id,
      sections: [
        section({ name: 'First', topics: [topic] }),
        section({ name: 'Second', topics: [topic] }),
      ],
    });
    const validated = data<Template>(await act(created, 'validate'));
    expect(validated.validation?.status).toBe('FAILED');
    expect(validated.validation?.sections.map((item) => item.missingCount)).toEqual([0, 0]);
    expect(validated.validation?.errors[0]?.message).toContain('only 6');
  });

  it('stores a validated resume policy per version, keeps it on updates and copies it forward', async () => {
    const none = await create();
    expect(none.resumePolicy).toBeNull();

    // A partial policy is completed with the defaults.
    const created = await create({ resumePolicy: { maxResumes: 3, allowNewTabResume: false } });
    expect(created.resumePolicy).toEqual({
      enabled: true,
      maxResumes: 3,
      allowNewTabResume: false,
      allowBrowserRestart: true,
      timerContinuesWhileOffline: true,
    });

    for (const bad of [
      { maxResumes: 21 },
      { maxResumes: -1 },
      { maxResumes: 1.5 },
      { timerContinuesWhileOffline: false },
      { unknownSwitch: true },
    ]) {
      const refused = await call(
        'portalA',
        'POST',
        TEMPLATES,
        configuration({ resumePolicy: bad }),
      );
      expect(refused.statusCode, JSON.stringify(bad)).toBe(400);
      expect(errorOf(refused).code).toBe('VALIDATION_FAILED');
    }

    // Omitted on update: unchanged. A new value is saved and audited. null clears it.
    const keep = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ name: `Kept ${run}` }),
        expectedUpdatedAt: created.updatedAt,
      }),
    );
    expect(keep.resumePolicy).toMatchObject({ maxResumes: 3, allowNewTabResume: false });
    const changed = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ resumePolicy: { enabled: false, maxResumes: 0 } }),
        expectedUpdatedAt: keep.updatedAt,
      }),
    );
    expect(changed.resumePolicy).toMatchObject({ enabled: false, maxResumes: 0 });
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'exam-templates.template.updated' &&
          JSON.stringify(event).includes('resumePolicy'),
      ),
    ).toBe(true);
    const cleared = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ resumePolicy: null }),
        expectedUpdatedAt: changed.updatedAt,
      }),
    );
    expect(cleared.resumePolicy).toBeNull();

    // A published version is locked, and the next version starts from its policy.
    const topic = `Resume ${run}`;
    await addQuestions(6, { topic });
    const publishable = await create({
      sections: [section({ name: 'Resume', topics: [topic] })],
      resumePolicy: { maxResumes: 2 },
    });
    const published = data<Template>(await act(publishable, 'publish'));
    expect(published.resumePolicy?.maxResumes).toBe(2);
    const locked = await call('portalA', 'PUT', `${TEMPLATES}/${publishable.id}`, {
      ...configuration({ resumePolicy: { maxResumes: 9 } }),
      expectedUpdatedAt: published.updatedAt,
    });
    expect(locked.statusCode).toBe(409);
    expect(errorOf(locked).code).toBe('EXAM_TEMPLATE_LOCKED');
    const next = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${publishable.id}/versions`),
      201,
    );
    expect(next.resumePolicy).toMatchObject({ maxResumes: 2 });
  });

  it('stores a validated proctoring policy per version, keeps it on updates and locks it when published', async () => {
    expect((await create()).proctoringPolicy).toBeNull();
    // A partial policy is completed with the defaults.
    const created = await create({
      proctoringPolicy: { maxViolations: 4, action: 'FORCE_SUBMIT' },
    });
    expect(created.proctoringPolicy).toEqual({
      enabled: true,
      maxViolations: 4,
      flagAfter: 3,
      action: 'FORCE_SUBMIT',
    });
    for (const bad of [
      { maxViolations: 0 },
      { maxViolations: 51 },
      { maxViolations: 2, flagAfter: 3 },
      { action: 'TERMINATE' },
      { unknownSwitch: true },
    ]) {
      const refused = await call(
        'portalA',
        'POST',
        TEMPLATES,
        configuration({ proctoringPolicy: bad }),
      );
      expect(refused.statusCode, JSON.stringify(bad)).toBe(400);
      expect(errorOf(refused).code).toBe('VALIDATION_FAILED');
    }
    const keep = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ name: `Proctor kept ${run}` }),
        expectedUpdatedAt: created.updatedAt,
      }),
    );
    expect(keep.proctoringPolicy).toMatchObject({ maxViolations: 4, action: 'FORCE_SUBMIT' });
    const changed = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ proctoringPolicy: { enabled: false } }),
        expectedUpdatedAt: keep.updatedAt,
      }),
    );
    expect(changed.proctoringPolicy).toMatchObject({ enabled: false });
    expect(
      auditEvents.some(
        (event) =>
          event.action === 'exam-templates.template.updated' &&
          JSON.stringify(event).includes('proctoringPolicy'),
      ),
    ).toBe(true);
    const cleared = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ proctoringPolicy: null }),
        expectedUpdatedAt: changed.updatedAt,
      }),
    );
    expect(cleared.proctoringPolicy).toBeNull();

    const topic = `Proctor ${run}`;
    await addQuestions(6, { topic });
    const publishable = await create({
      sections: [section({ name: 'Proctor', topics: [topic] })],
      proctoringPolicy: { maxViolations: 6, flagAfter: 2 },
    });
    const published = data<Template>(await act(publishable, 'publish'));
    expect(published.proctoringPolicy).toMatchObject({ maxViolations: 6, flagAfter: 2 });
    const locked = await call('portalA', 'PUT', `${TEMPLATES}/${publishable.id}`, {
      ...configuration({ proctoringPolicy: { maxViolations: 9 } }),
      expectedUpdatedAt: published.updatedAt,
    });
    expect(locked.statusCode).toBe(409);
    expect(errorOf(locked).code).toBe('EXAM_TEMPLATE_LOCKED');
    const next = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${publishable.id}/versions`),
      201,
    );
    expect(next.proctoringPolicy).toMatchObject({ maxViolations: 6, flagAfter: 2 });
  });

  it('stores a validated scoring configuration per version, keeps it on updates and locks it when published', async () => {
    expect((await create()).scoringConfig).toBeNull();
    // A partial configuration is completed with the defaults.
    const created = await create({
      scoringConfig: { tieBreakers: ['MORE_CORRECT', 'EARLIER_SUBMISSION'], scorePrecision: 1 },
    });
    expect(created.scoringConfig).toEqual({
      scorePrecision: 1,
      percentagePrecision: 2,
      allowNegativeScores: false,
      multipleChoice: null,
      sectionMinimumPercentage: null,
      tieBreakers: ['MORE_CORRECT', 'EARLIER_SUBMISSION'],
      qualification: { nextLevel: null },
      sections: [],
    });
    for (const bad of [
      { scorePrecision: 5 },
      { tieBreakers: ['MORE_CORRECT', 'MORE_CORRECT'] },
      { tieBreakers: ['LUCKY_DRAW'] },
      { multipleChoice: 'GUESS' },
      { sectionMinimumPercentage: 101 },
      { sections: [{ position: 0 }] },
      { qualification: { nextLevel: 'bad;level' } },
      { unknownSwitch: true },
    ]) {
      const refused = await call(
        'portalA',
        'POST',
        TEMPLATES,
        configuration({ scoringConfig: bad }),
      );
      expect(refused.statusCode, JSON.stringify(bad)).toBe(400);
      expect(errorOf(refused).code).toBe('VALIDATION_FAILED');
    }
    const keep = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ name: `Scoring kept ${run}` }),
        expectedUpdatedAt: created.updatedAt,
      }),
    );
    expect(keep.scoringConfig).toMatchObject({ scorePrecision: 1 });
    const changed = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({
          scoringConfig: {
            allowNegativeScores: true,
            sections: [{ position: 1, negativeMarks: 0.25 }],
            qualification: { nextLevel: 'LEVEL_2' },
          },
        }),
        expectedUpdatedAt: keep.updatedAt,
      }),
    );
    expect(changed.scoringConfig).toMatchObject({
      allowNegativeScores: true,
      sections: [{ position: 1, negativeMarks: 0.25 }],
      qualification: { nextLevel: 'LEVEL_2' },
    });
    const cleared = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${created.id}`, {
        ...configuration({ scoringConfig: null }),
        expectedUpdatedAt: changed.updatedAt,
      }),
    );
    expect(cleared.scoringConfig).toBeNull();

    const topic = `Scoring ${run}`;
    await addQuestions(6, { topic });
    const publishable = await create({
      sections: [section({ name: 'Scoring', topics: [topic] })],
      scoringConfig: { multipleChoice: 'ALL_OR_NOTHING' },
    });
    const published = data<Template>(await act(publishable, 'publish'));
    expect(published.scoringConfig).toMatchObject({ multipleChoice: 'ALL_OR_NOTHING' });
    const locked = await call('portalA', 'PUT', `${TEMPLATES}/${publishable.id}`, {
      ...configuration({ scoringConfig: { multipleChoice: 'PARTIAL_MARKING' } }),
      expectedUpdatedAt: published.updatedAt,
    });
    expect(locked.statusCode).toBe(409);
    expect(errorOf(locked).code).toBe('EXAM_TEMPLATE_LOCKED');
    const next = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${publishable.id}/versions`),
      201,
    );
    expect(next.scoringConfig).toMatchObject({ multipleChoice: 'ALL_OR_NOTHING' });
  });
});

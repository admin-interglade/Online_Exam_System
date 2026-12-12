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
 * Exams that follow an exam template version (ADR 0020) against PostgreSQL: only a published
 * actual version of the exam's own category and level can be used, the exam keeps its version
 * when a newer one is published, and the link freezes once the exam is no longer a draft. Set
 * TEST_DATABASE_URL to enable. Admins are injected with an `x-test-user` header.
 */
const url = process.env.TEST_DATABASE_URL;
const TEMPLATES = '/api/v1/admin/exam-templates';
const EXAMS = '/api/v1/admin/exams';

interface Template {
  id: string;
  versionId: string;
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
  versions: { version: number; status: string; examCount: number }[];
  allowedActions: { edit: boolean; validate: boolean; publish: boolean; createVersion: boolean };
}
interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('exam template version link (PostgreSQL)', () => {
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

  interface Exam {
    id: string;
    status: string;
    categoryId: string;
    examLevelId: string;
    updatedAt: string;
    templateVersion: {
      versionId: string;
      templateId: string;
      version: number;
      name: string;
      templateType: string;
      status: string;
    } | null;
  }

  const topic = () => `Link ${run}`;
  const examBody = (overrides: Record<string, unknown> = {}) => ({
    code: `EX-${run}-${String((sequence += 1))}`,
    title: 'Exam with a template',
    categoryId,
    examLevelId: levelId,
    durationMinutes: 60,
    totalMarks: 10,
    ...overrides,
  });
  const createExam = (overrides: Record<string, unknown> = {}) =>
    call('portalA', 'POST', EXAMS, examBody(overrides));

  /** A published version-1 template with enough approved questions. */
  async function publishedTemplate(overrides: Record<string, unknown> = {}): Promise<Template> {
    await addQuestions(5, { topic: topic() });
    const created = await create({
      sections: [section({ topics: [topic()], questionCount: 1 })],
      ...overrides,
    });
    return data<Template>(await act(created, 'publish'));
  }
  const versionIdOf = async (template: Template, version = 1): Promise<string> =>
    (
      await database.db
        .selectFrom('exam_template_versions')
        .select('id')
        .where('template_id', '=', template.id)
        .where('version_number', '=', version)
        .executeTakeFirstOrThrow()
    ).id;

  it('creates an exam that follows a published template version', async () => {
    const template = await publishedTemplate({ name: `Followed ${run}` });
    const versionId = await versionIdOf(template);
    const exam = data<Exam>(await createExam({ templateVersionId: versionId }), 201);
    expect(exam.templateVersion).toEqual({
      versionId,
      templateId: template.id,
      version: 1,
      name: `Followed ${run}`,
      templateType: 'ACTUAL',
      status: 'PUBLISHED',
    });
    expect(data<Exam>(await call('portalA', 'GET', `${EXAMS}/${exam.id}`)).templateVersion).toEqual(
      exam.templateVersion,
    );
    expect(audited('exams.exam.created')).toBe(true);

    const withoutLink = data<Exam>(await createExam(), 201);
    expect(withoutLink.templateVersion).toBeNull();
  });

  it('refuses a draft, practice, unknown or other-level version', async () => {
    const draft = await create({ name: `Draft only ${run}` });
    const draftVersion = await versionIdOf(draft);
    const practice = await publishedTemplate({ templateType: 'PRACTICE' });
    const otherLevel = await publishedTemplate({ examLevelId: level2Id });

    const refused = async (templateVersionId: string, message: RegExp) => {
      const response = await createExam({ templateVersionId });
      expect(response.statusCode).toBe(400);
      const detail = errorOf(response).details?.[0];
      expect(detail?.field).toBe('templateVersionId');
      expect(detail?.issue).toMatch(message);
    };
    await refused(draftVersion, /published/i);
    await refused(await versionIdOf(practice), /practice/i);
    await refused(await versionIdOf(otherLevel), /category and level/i);
    await refused(randomUUID(), /known template version/i);
    expect((await createExam({ templateVersionId: 'not-a-uuid' })).statusCode).toBe(400);
  });

  it('keeps the exam on its version when a newer version is published', async () => {
    const template = await publishedTemplate({ name: `Versioned ${run}` });
    const v1 = await versionIdOf(template);
    const exam = data<Exam>(await createExam({ templateVersionId: v1 }), 201);

    const draftV2 = data<Template>(
      await call('portalA', 'POST', `${TEMPLATES}/${template.id}/versions`),
      201,
    );
    const changed = data<Template>(
      await call('portalA', 'PUT', `${TEMPLATES}/${template.id}`, {
        ...configuration({
          name: `Versioned ${run} v2`,
          sections: [section({ topics: [topic()], questionCount: 1 })],
        }),
        expectedUpdatedAt: draftV2.updatedAt,
      }),
    );
    const published = data<Template>(await act(changed, 'publish'));
    expect(published).toMatchObject({ version: 2, publishedVersion: 2 });

    const after = data<Exam>(await call('portalA', 'GET', `${EXAMS}/${exam.id}`));
    expect(after.templateVersion).toMatchObject({
      versionId: v1,
      version: 1,
      name: `Versioned ${run}`,
    });

    const history = data<Template>(await call('portalA', 'GET', `${TEMPLATES}/${template.id}`));
    expect(history.versions.map(({ version, examCount }) => [version, examCount])).toEqual([
      [2, 0],
      [1, 1],
    ]);
  });

  it('links, changes and clears the version of a draft exam', async () => {
    const template = await publishedTemplate();
    const versionId = await versionIdOf(template);
    const exam = data<Exam>(await createExam(), 201);

    const linked = data<Exam>(
      await call('portalA', 'PUT', `${EXAMS}/${exam.id}`, {
        templateVersionId: versionId,
        expectedUpdatedAt: exam.updatedAt,
      }),
    );
    expect(linked.templateVersion?.versionId).toBe(versionId);

    const cleared = data<Exam>(
      await call('portalA', 'PUT', `${EXAMS}/${exam.id}`, {
        templateVersionId: null,
        expectedUpdatedAt: linked.updatedAt,
      }),
    );
    expect(cleared.templateVersion).toBeNull();
  });

  it('refuses a category or level change that no longer matches the linked version', async () => {
    const template = await publishedTemplate();
    const exam = data<Exam>(
      await createExam({ templateVersionId: await versionIdOf(template) }),
      201,
    );
    const response = await call('portalA', 'PUT', `${EXAMS}/${exam.id}`, {
      examLevelId: level2Id,
    });
    expect(response.statusCode).toBe(400);
    expect(errorOf(response).details?.[0]?.field).toBe('templateVersionId');
  });

  it('freezes the link once the exam is no longer a draft', async () => {
    const template = await publishedTemplate();
    const other = await publishedTemplate();
    const exam = data<Exam>(
      await createExam({ templateVersionId: await versionIdOf(template) }),
      201,
    );
    await database.db
      .updateTable('exams')
      .set({ status: 'SCHEDULED' })
      .where('id', '=', exam.id)
      .execute();

    const change = await call('portalA', 'PUT', `${EXAMS}/${exam.id}`, {
      templateVersionId: await versionIdOf(other),
    });
    expect(change.statusCode).toBe(409);
    const clear = await call('portalA', 'PUT', `${EXAMS}/${exam.id}`, { templateVersionId: null });
    expect(clear.statusCode).toBe(409);

    // Whatever code calls the database, the trigger keeps the historical link.
    await expect(
      database.db
        .updateTable('exams')
        .set({ template_version_id: null })
        .where('id', '=', exam.id)
        .execute(),
    ).rejects.toThrow(/template version is locked/);
    const after = data<Exam>(await call('portalA', 'GET', `${EXAMS}/${exam.id}`));
    expect(after.templateVersion?.version).toBe(1);
  });

  it('does not delete a version that an exam follows', async () => {
    const template = await publishedTemplate();
    const versionId = await versionIdOf(template);
    await createExam({ templateVersionId: versionId });
    await expect(
      database.db.deleteFrom('exam_template_versions').where('id', '=', versionId).execute(),
    ).rejects.toThrow();
  });

  it('lists only published actual versions of the exam category and level', async () => {
    const usable = await publishedTemplate({ name: `Usable ${run}` });
    await publishedTemplate({ name: `Practice ${run}`, templateType: 'PRACTICE' });
    await publishedTemplate({ name: `Level 2 ${run}`, examLevelId: level2Id });
    await create({ name: `Draft ${run}` });

    const versions = data<
      {
        versionId: string;
        templateId: string;
        version: number;
        name: string;
        totalQuestions: number;
        examCount: number;
      }[]
    >(
      await call(
        'portalA',
        'GET',
        `${TEMPLATES}/usable-versions?categoryId=${categoryId}&examLevelId=${levelId}`,
      ),
    );
    const names = versions.map((item) => item.name);
    expect(names).toContain(`Usable ${run}`);
    expect(names).not.toContain(`Practice ${run}`);
    expect(names).not.toContain(`Level 2 ${run}`);
    expect(names).not.toContain(`Draft ${run}`);
    const found = versions.find((item) => item.name === `Usable ${run}`);
    expect(found).toMatchObject({
      versionId: await versionIdOf(usable),
      templateId: usable.id,
      version: 1,
      totalQuestions: 1,
      examCount: 0,
    });
    expect(usable.versionId).toBe(found?.versionId);

    expect(
      (await call('portalA', 'GET', `${TEMPLATES}/usable-versions?categoryId=${categoryId}`))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call(
          'studentA',
          'GET',
          `${TEMPLATES}/usable-versions?categoryId=${categoryId}&examLevelId=${levelId}`,
        )
      ).statusCode,
    ).toBe(403);
  });
});

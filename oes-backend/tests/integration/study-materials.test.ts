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
import { StudentDashboardRepository } from '../../src/modules/student-dashboard/student-dashboard.repository.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Study material library against PostgreSQL. Set TEST_DATABASE_URL. The suite runs in order:
 * materials are created and changed step by step, and later tests reuse earlier ones.
 */
const url = process.env.TEST_DATABASE_URL;
const ADMIN = '/api/v1/admin/study-materials';
const STUDENT = '/api/v1/student/study-materials';
const HOUR = 3_600_000;
// Small limits, so that "too large" needs only a few kilobytes.
const LIMITS = {
  STUDY_MATERIALS_MAX_FILE_BYTES: '2048',
  STUDY_MATERIALS_MAX_VIDEO_BYTES: '4096',
};

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const PDF_TWO = Buffer.from('%PDF-1.7\n2 0 obj\n<<>>\nendobj\n%%EOF\n');
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0]);

interface Envelope<T> {
  data: T;
  meta?: {
    pagination: { totalItems: number; page: number; pageSize: number };
    filters?: {
      levels: { id: string }[];
      categories: { id: string }[];
      sections: { id: string; topics: { id: string }[] }[];
      types: { code: string }[];
      difficulties: { code: string }[];
    };
  };
}

interface Named {
  id: string;
  name: string;
}

interface Material {
  id: string;
  title: string;
  type: string;
  status: string;
  level: Named | null;
  category: Named | null;
  section: Named | null;
  topic: Named | null;
  difficulty: string | null;
  visibility: { type: string; categoryIds: string[]; categories: Named[] };
  downloadAllowed: boolean;
  hasSource: boolean;
  fileName: string | null;
  fileSize: number | null;
  contentType: string | null;
  externalUrl: string | null;
  videoProvider: string | null;
  content?: string | null;
  publishedAt: string | null;
  updatedAt: string;
  allowedActions: string[];
}

interface Detail {
  id: string;
  type: string;
  downloadAllowed: boolean;
  content: string | null;
  accessUrl: string | null;
  expiresAt: string | null;
  externalUrl: string | null;
}

describe.skipIf(!url)('Study material library API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';
  const call = (method: string, who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      ...(payload === undefined ? {} : { payload }),
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse, status: number) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{
      error: { code: string; message: string; details?: { field?: string; issue: string }[] };
    }>().error;
  };

  async function upload(
    who: string | null,
    materialId: string,
    fileName: string,
    contentType: string,
    bytes: Buffer,
    field = 'file',
  ) {
    const form = new FormData();
    form.append(field, new File([bytes], fileName, { type: contentType }));
    const request = new Request('http://localhost/', { method: 'POST', body: form });
    return app.inject({
      method: 'POST',
      url: `${ADMIN}/${materialId}/file`,
      headers: {
        origin: ALLOWED_ORIGIN,
        'content-type': request.headers.get('content-type') ?? '',
        ...(who ? { 'x-test-user': who } : {}),
      },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  }

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null,
    key: string,
  ) {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        display_name: `${key} ${run}`,
        email: `sm.${run}.${n}@example.com`,
        mobile: `+919${run}${n}`,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    principals.set(key, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId },
      expiresAt: new Date(Date.now() + HOUR),
    });
    ids[key] = user.id;
    return user.id;
  }

  async function createStudent(
    key: string,
    organizationId: string,
    schoolId: string | null,
    categoryId: string,
  ) {
    const userId = await createUser(ROLES.STUDENT, organizationId, schoolId, key);
    await database.db
      .insertInto('student_profiles')
      .values({
        user_id: userId,
        organization_id: organizationId,
        school_id: schoolId,
        school_name_other: schoolId ? null : 'Some Other School',
        full_name: `Student ${key}`,
        date_of_birth: '2016-04-10',
        age_at_registration: 10,
        grade: 5,
        gender: 'PREFER_NOT_TO_SAY',
        parent_guardian_name: 'Guardian',
        address: 'Test address',
        category_id: categoryId,
        category_status: 'ASSIGNED',
        category_review_reason: null,
      })
      .execute();
  }

  const one = async (query: ReturnType<typeof sql<{ id: string }>>) => {
    const { rows } = await query.execute(database.db);
    return rows[0]?.id ?? '';
  };

  /** A published, QUALIFIED result of the student for an exam of the level (as evaluation leaves it). */
  async function qualify(studentKey: string, levelKey: string, categoryKey: string) {
    const examId = await one(sql<{ id: string }>`
      insert into exams (organization_id, category_id, exam_level_id, code, title, status,
        starts_at, ends_at, duration_minutes, total_marks, published_at)
      values (${orgA}, ${id(categoryKey)}, ${id(levelKey)}, ${`QX-${run}-${studentKey}`},
        'Qualifier', 'PUBLISHED', ${new Date(Date.now() - 3 * HOUR)},
        ${new Date(Date.now() - 2 * HOUR)}, 60, 100, now())
      returning id`);
    const registrationId = await one(sql<{ id: string }>`
      insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
      values (${orgA}, ${examId}, ${id(studentKey)}, 'CONFIRMED', now()) returning id`);
    const attemptId = await one(sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, exam_id, student_id, registration_id, attempt_number, status,
         started_at, expires_at, submitted_at)
      values (${orgA}, ${examId}, ${id(studentKey)}, ${registrationId}, 1, 'SUBMITTED',
        ${new Date(Date.now() - 150 * 60_000)}, ${new Date(Date.now() - 100 * 60_000)},
        ${new Date(Date.now() - 110 * 60_000)})
      returning id`);
    await sql`
      insert into results
        (organization_id, exam_id, student_id, attempt_id, total_marks, marks_obtained, percentage,
         outcome, status, computed_at, published_at)
      values (${orgA}, ${examId}, ${id(studentKey)}, ${attemptId}, 100, 80, 80, 'PASS',
        'PUBLISHED', now(), now())`.execute(database.db);
    await sql`
      insert into exam_evaluations
        (organization_id, attempt_id, exam_id, student_id, category_id, answer_key_version,
         evaluation_version, status, is_active, maximum_marks, score, percentage, result,
         qualification_status, next_level_code)
      values (${orgA}, ${attemptId}, ${examId}, ${id(studentKey)}, ${id(categoryKey)}, 1, 1,
        'COMPLETED', true, 100, 80, 80, 'PASS', 'QUALIFIED', 'Level 2')`.execute(database.db);
  }

  const create = async (overrides: Record<string, unknown> = {}, who = 'portalAdmin') =>
    data<Material>(
      await call('POST', who, ADMIN, {
        title: `Material ${String(sequence++)} ${run}`,
        type: 'PDF',
        levelId: id('level1'),
        categoryId: id('junior'),
        ...overrides,
      }),
      201,
    );
  const get = async (materialId: string, who = 'portalAdmin') =>
    data<Material>(await call('GET', who, `${ADMIN}/${materialId}`));
  const publish = async (materialId: string) =>
    data<Material>(await call('POST', 'portalAdmin', `${ADMIN}/${materialId}/publish`, {}));
  /** A published PDF material, with the file uploaded. */
  const publishedPdf = async (overrides: Record<string, unknown> = {}) => {
    const material = await create(overrides);
    data<Material>(await upload('portalAdmin', material.id, 'a.pdf', 'application/pdf', PDF));
    return publish(material.id);
  };
  const studentOpen = (who: string, materialId: string) =>
    call('GET', who, `${STUDENT}/${materialId}`);
  const studentIds = async (who: string, query = '') =>
    data<{ id: string }[]>(await call('GET', who, `${STUDENT}?pageSize=100${query}`)).map(
      (item) => item.id,
    );

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', ...LIMITS };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);

    for (const [key, org] of [
      ['school1', orgA],
      ['school2', orgA],
      ['schoolB', orgB],
    ] as const) {
      ids[key] = await one(sql<{ id: string }>`
        insert into schools (organization_id, name, is_active)
        values (${org}, ${`${key} ${run}`}, true) returning id`);
    }
    for (const [key, org] of [
      ['junior', orgA],
      ['senior', orgA],
      ['categoryB', orgB],
    ] as const) {
      ids[key] = await one(sql<{ id: string }>`
        insert into student_categories
          (organization_id, code, name, min_age, max_age, min_grade, max_grade, priority)
        values (${org}, ${`${key}-${run}`}, ${`Category ${key}`}, 5, 18, 1, 12, 1) returning id`);
    }
    ids.inactiveCategory = await one(sql<{ id: string }>`
      insert into student_categories
        (organization_id, code, name, min_age, max_age, min_grade, max_grade, priority, is_active)
      values (${orgA}, ${`off-${run}`}, 'Category off', 5, 18, 1, 12, 1, false) returning id`);
    for (const [key, org, sequenceNumber] of [
      ['level1', orgA, 1],
      ['level2', orgA, 2],
      ['levelB', orgB, 1],
    ] as const) {
      ids[key] = await one(sql<{ id: string }>`
        insert into exam_levels (organization_id, code, name, sequence)
        values (${org}, ${`${key}-${run}`}, ${`Level ${key}`}, ${sequenceNumber}) returning id`);
    }

    await createUser(ROLES.PORTAL_ADMIN, orgA, null, 'portalAdmin');
    await createUser(ROLES.PORTAL_ADMIN, orgB, null, 'portalAdminB');
    await createUser(ROLES.ORGANIZATION_ADMIN, orgA, null, 'orgAdmin');
    await createUser(ROLES.SCHOOL_ADMIN, orgA, id('school1'), 'schoolAdmin');
    await createStudent('s1', orgA, id('school1'), id('junior'));
    await createStudent('s2', orgA, id('school1'), id('senior'));
    await createStudent('s3', orgA, id('school2'), id('junior'));
    await createStudent('sB', orgB, id('schoolB'), id('categoryB'));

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

  // --- access --------------------------------------------------------------------------------

  it('answers 401 without a session and 403 to the wrong role', async () => {
    const someId = randomUUID();
    for (const path of [
      ADMIN,
      `${ADMIN}/options`,
      `${ADMIN}/${someId}`,
      STUDENT,
      `${STUDENT}/${someId}`,
    ]) {
      expect((await call('GET', null, path)).statusCode, path).toBe(401);
    }
    expect((await call('POST', null, ADMIN, { title: 'x', type: 'PDF' })).statusCode).toBe(401);
    expect((await call('GET', null, `${STUDENT}/${someId}/download`)).statusCode).toBe(401);
    // Only a Portal Admin manages the library; the student side is for students only.
    for (const who of ['orgAdmin', 'schoolAdmin', 's1']) {
      expect((await call('GET', who, ADMIN)).statusCode, who).toBe(403);
      expect((await call('GET', who, `${ADMIN}/options`)).statusCode, who).toBe(403);
      expect((await call('POST', who, ADMIN, { title: 'x', type: 'PDF' })).statusCode, who).toBe(
        403,
      );
      expect((await call('POST', who, `${ADMIN}/sections`, { name: 'x' })).statusCode, who).toBe(
        403,
      );
    }
    for (const who of ['portalAdmin', 'orgAdmin', 'schoolAdmin']) {
      expect((await call('GET', who, STUDENT)).statusCode, who).toBe(403);
      expect((await call('GET', who, `${STUDENT}/${someId}/download`)).statusCode, who).toBe(403);
    }
  });

  // --- sections, topics and options --------------------------------------------------------------

  it('creates sections and topics, rejects duplicates and lists them in the options', async () => {
    const numbers = data<{ id: string; name: string }>(
      await call('POST', 'portalAdmin', `${ADMIN}/sections`, { name: `Numbers ${run}` }),
      201,
    );
    ids.numbers = numbers.id;
    ids.logic = data<{ id: string }>(
      await call('POST', 'portalAdmin', `${ADMIN}/sections`, { name: `Logic ${run}` }),
      201,
    ).id;
    expect(
      errorOf(
        await call('POST', 'portalAdmin', `${ADMIN}/sections`, { name: `NUMBERS ${run}` }),
        409,
      ).code,
    ).toBe('CONFLICT');
    ids.addition = data<{ id: string }>(
      await call('POST', 'portalAdmin', `${ADMIN}/topics`, {
        sectionId: id('numbers'),
        name: `Addition ${run}`,
      }),
      201,
    ).id;
    ids.patterns = data<{ id: string }>(
      await call('POST', 'portalAdmin', `${ADMIN}/topics`, {
        sectionId: id('logic'),
        name: `Patterns ${run}`,
      }),
      201,
    ).id;
    expect(
      (
        await call('POST', 'portalAdmin', `${ADMIN}/topics`, {
          sectionId: id('numbers'),
          name: `addition ${run}`,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      errorOf(
        await call('POST', 'portalAdmin', `${ADMIN}/topics`, {
          sectionId: randomUUID(),
          name: 'Orphan',
        }),
        422,
      ).code,
    ).toBe('STUDY_MATERIAL_CLASSIFICATION_INVALID');
    // Another organization cannot attach a topic to this section.
    expect(
      (
        await call('POST', 'portalAdminB', `${ADMIN}/topics`, {
          sectionId: id('numbers'),
          name: 'Intruder',
        })
      ).statusCode,
    ).toBe(422);

    const options = data<{
      levels: Named[];
      categories: Named[];
      sections: { id: string; topics: { id: string }[] }[];
      types: { code: string }[];
      difficulties: { code: string }[];
      visibilityTypes: { code: string }[];
      statuses: { code: string }[];
      videoProviders: string[];
      limits: { maxFileBytes: number; maxVideoBytes: number; signedUrlTtlSeconds: number };
    }>(await call('GET', 'portalAdmin', `${ADMIN}/options`));
    expect(options.levels.map((item) => item.id).sort()).toEqual(
      [id('level1'), id('level2')].sort(),
    );
    expect(options.categories.map((item) => item.id).sort()).toEqual(
      [id('junior'), id('senior')].sort(),
    );
    expect(options.categories.map((item) => item.id)).not.toContain(id('inactiveCategory'));
    const section = options.sections.find((item) => item.id === id('numbers'));
    expect(section?.topics.map((item) => item.id)).toEqual([id('addition')]);
    expect(options.types.map((item) => item.code)).toEqual([
      'PDF',
      'VIDEO',
      'VIDEO_LINK',
      'ARTICLE',
      'WORKSHEET',
    ]);
    expect(options.difficulties.map((item) => item.code)).toEqual(['EASY', 'MEDIUM', 'HARD']);
    expect(options.visibilityTypes.map((item) => item.code)).toEqual([
      'ALL_STUDENTS',
      'NON_QUALIFIED_STUDENTS',
      'SPECIFIC_CATEGORIES',
    ]);
    expect(options.statuses.map((item) => item.code)).toEqual(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
    expect(options.videoProviders).toEqual(['youtube.com', 'youtu.be', 'vimeo.com']);
    expect(options.limits).toMatchObject({
      maxFileBytes: 2048,
      maxVideoBytes: 4096,
      signedUrlTtlSeconds: 600,
    });
    expect(auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining(['study-materials.section.created', 'study-materials.topic.created']),
    );
  });

  // --- create and validation -----------------------------------------------------------------------

  it('validates the request body and the classification', async () => {
    expect((await call('POST', 'portalAdmin', ADMIN, { type: 'PDF' })).statusCode).toBe(400);
    expect(
      (await call('POST', 'portalAdmin', ADMIN, { title: 'x', type: 'DOCX' })).statusCode,
    ).toBe(400);
    expect(
      (await call('POST', 'portalAdmin', ADMIN, { title: 'x', type: 'PDF', extra: 1 })).statusCode,
    ).toBe(400);
    // A material is created as a draft; PUBLISHED goes through /publish.
    const published = errorOf(
      await call('POST', 'portalAdmin', ADMIN, { title: 'x', type: 'PDF', status: 'PUBLISHED' }),
      422,
    );
    expect(published.code).toBe('STUDY_MATERIAL_NOT_PUBLISHABLE');

    const invalid = async (body: Record<string, unknown>) =>
      errorOf(
        await call('POST', 'portalAdmin', ADMIN, { title: 'Bad', type: 'PDF', ...body }),
        422,
      );
    expect((await invalid({ topicId: id('addition') })).details?.[0]?.field).toBe('sectionId');
    expect(
      (await invalid({ sectionId: id('logic'), topicId: id('addition') })).details?.[0]?.field,
    ).toBe('topicId');
    expect((await invalid({ levelId: id('levelB') })).details?.[0]?.field).toBe('levelId');
    expect((await invalid({ categoryId: id('categoryB') })).details?.[0]?.field).toBe('categoryId');
    expect((await invalid({ categoryId: id('inactiveCategory') })).details?.[0]?.field).toBe(
      'categoryId',
    );
    expect((await invalid({ levelId: randomUUID() })).code).toBe(
      'STUDY_MATERIAL_CLASSIFICATION_INVALID',
    );
    // NON_QUALIFIED_STUDENTS needs the target level.
    expect(
      (
        await invalid({
          visibility: { type: 'NON_QUALIFIED_STUDENTS' },
          levelId: null,
        })
      ).details?.[0]?.field,
    ).toBe('levelId');
    expect(
      (await invalid({ visibility: { type: 'SPECIFIC_CATEGORIES', categoryIds: [] } })).details?.[0]
        ?.field,
    ).toBe('categoryIds');
    // Content belongs to articles only.
    expect(
      (await call('POST', 'portalAdmin', ADMIN, { title: 'x', type: 'PDF', content: '<p>x</p>' }))
        .statusCode,
    ).toBe(400);
  });

  // --- the whole path --------------------------------------------------------------------------

  it('creates a draft, uploads a file, publishes it and serves it to a student', async () => {
    const draft = await create({
      title: `Counting worksheet ${run}`,
      description: 'Practice for sums',
      sectionId: id('numbers'),
      topicId: id('addition'),
      difficulty: 'EASY',
    });
    ids.pdf = draft.id;
    expect(draft).toMatchObject({
      status: 'DRAFT',
      type: 'PDF',
      hasSource: false,
      downloadAllowed: true,
      level: { id: id('level1') },
      category: { id: id('junior') },
      section: { id: id('numbers') },
      topic: { id: id('addition') },
      difficulty: 'EASY',
      visibility: { type: 'ALL_STUDENTS', categoryIds: [] },
      publishedAt: null,
    });
    expect(draft.allowedActions).toEqual(
      expect.arrayContaining(['EDIT', 'PUBLISH', 'ARCHIVE', 'REPLACE_FILE', 'SET_VISIBILITY']),
    );
    expect(draft.allowedActions).not.toContain('UNPUBLISH');

    // Not publishable without its file.
    const blocked = errorOf(
      await call('POST', 'portalAdmin', `${ADMIN}/${draft.id}/publish`, {}),
      422,
    );
    expect(blocked.code).toBe('STUDY_MATERIAL_NOT_PUBLISHABLE');
    expect(blocked.details?.map((item) => item.field)).toEqual(['source']);
    // A draft is invisible to students.
    expect((await studentOpen('s1', draft.id)).statusCode).toBe(404);
    expect(await studentIds('s1')).not.toContain(draft.id);

    const uploaded = data<Material>(
      await upload('portalAdmin', draft.id, 'Sums.pdf', 'application/pdf', PDF),
    );
    expect(uploaded).toMatchObject({
      hasSource: true,
      fileName: 'Sums.pdf',
      fileSize: PDF.byteLength,
      contentType: 'application/pdf',
    });
    // The storage key never leaves the server.
    const raw = JSON.stringify(
      await call('GET', 'portalAdmin', `${ADMIN}/${draft.id}`).then((r) => r.json()),
    );
    expect(raw).not.toMatch(/storage|study-materials\/|mock-storage/i);
    const stored = await database.db
      .selectFrom('study_materials')
      .select(['storage_key', 'checksum_sha256', 'size_bytes'])
      .where('id', '=', draft.id)
      .executeTakeFirstOrThrow();
    expect(stored.storage_key).toMatch(new RegExp(`^${orgA}/study-materials/[0-9a-f-]+\\.pdf$`));
    expect(stored.checksum_sha256).toMatch(/^[0-9a-f]{64}$/);
    ids.pdfKey = stored.storage_key ?? '';
    expect(await app.deps.integrations.storage.getObject(id('pdfKey'))).not.toBeNull();

    const live = await publish(draft.id);
    expect(live.status).toBe('PUBLISHED');
    expect(live.publishedAt).not.toBeNull();
    expect(live.allowedActions).toContain('UNPUBLISH');
    const flag = await database.db
      .selectFrom('study_materials')
      .select(['is_published', 'status', 'published_by'])
      .where('id', '=', draft.id)
      .executeTakeFirstOrThrow();
    expect(flag).toMatchObject({
      is_published: true,
      status: 'PUBLISHED',
      published_by: id('portalAdmin'),
    });
    // Publishing again changes nothing.
    expect((await publish(draft.id)).publishedAt).toBe(live.publishedAt);

    // The student's list, with the filter options of what is available.
    const list = await call('GET', 's1', `${STUDENT}?search=${encodeURIComponent('worksheet')}`);
    const body = list.json<Envelope<{ id: string; type: string; downloadAllowed: boolean }[]>>();
    expect(list.statusCode, list.body).toBe(200);
    expect(body.data.map((item) => item.id)).toContain(draft.id);
    expect(body.data.find((item) => item.id === draft.id)).toMatchObject({
      type: 'PDF',
      downloadAllowed: true,
    });
    expect(body.meta?.filters?.sections.map((item) => item.id)).toContain(id('numbers'));
    expect(body.meta?.filters?.types.map((item) => item.code)).toContain('PDF');
    expect(body.meta?.filters?.levels.map((item) => item.id)).toContain(id('level1'));
    expect(JSON.stringify(body)).not.toMatch(/storage/i);

    // Open: a short-lived access URL, never a storage key.
    const before = Date.now();
    const opened = data<Detail>(await studentOpen('s1', draft.id));
    expect(opened.accessUrl).toMatch(/^mock-storage:\/\//);
    expect(opened.accessUrl).toContain('disposition=inline');
    expect(JSON.stringify(opened)).not.toMatch(/storage_?key/i);
    const ttl = new Date(opened.expiresAt ?? '').getTime() - before;
    expect(ttl).toBeGreaterThan(590_000);
    expect(ttl).toBeLessThan(610_000);

    // Download: a separate, attachment URL.
    const download = data<{ downloadUrl: string; fileName: string; expiresAt: string }>(
      await call('GET', 's1', `${STUDENT}/${draft.id}/download`),
    );
    expect(download.downloadUrl).toContain('disposition=attachment');
    expect(download.fileName).toBe('Sums.pdf');
    const post = data<{ downloadUrl: string }>(
      await call('POST', 's1', `${STUDENT}/${draft.id}/download`, {}),
    );
    expect(post.downloadUrl).toContain('disposition=attachment');

    const logs = await database.db
      .selectFrom('study_material_access_logs')
      .select('action')
      .where('material_id', '=', draft.id)
      .where('student_id', '=', id('s1'))
      .execute();
    expect(logs.filter((row) => row.action === 'VIEW')).toHaveLength(1);
    expect(logs.filter((row) => row.action === 'DOWNLOAD')).toHaveLength(2);
    const downloads = await database.db
      .selectFrom('study_material_downloads')
      .select(['status', 'ip_hash', 'user_agent'])
      .where('material_id', '=', draft.id)
      .execute();
    expect(downloads).toHaveLength(2);
    for (const row of downloads) {
      expect(row.status).toBe('ISSUED');
      expect(row.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.ip_hash).not.toMatch(/127\.0\.0\.1/);
      expect((row.user_agent ?? '').length).toBeLessThanOrEqual(200);
    }

    expect(auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'study-materials.material.created',
        'study-materials.material.file-replaced',
        'study-materials.material.published',
      ]),
    );
  });

  it('lists, filters and pages for the Portal Admin', async () => {
    const draft = await create({ title: `Hidden draft ${run} 50%_off`, difficulty: 'HARD' });
    const all = await call('GET', 'portalAdmin', `${ADMIN}?pageSize=100`);
    const body = all.json<Envelope<Material[]>>();
    expect(all.statusCode, all.body).toBe(200);
    expect(body.data.map((item) => item.id)).toEqual(expect.arrayContaining([id('pdf'), draft.id]));
    expect(body.data.every((item) => item.content === undefined)).toBe(true);
    // The ticket's `limit` is an alias of `pageSize`.
    const page = await call('GET', 'portalAdmin', `${ADMIN}?limit=1`);
    expect(page.json<Envelope<Material[]>>().data).toHaveLength(1);
    expect(page.json<Envelope<Material[]>>().meta?.pagination.pageSize).toBe(1);
    expect((await call('GET', 'portalAdmin', `${ADMIN}?pageSize=101`)).statusCode).toBe(400);

    const ofStatus = async (query: string) =>
      data<Material[]>(await call('GET', 'portalAdmin', `${ADMIN}?pageSize=100&${query}`)).map(
        (item) => item.id,
      );
    expect(await ofStatus('status=DRAFT')).toContain(draft.id);
    expect(await ofStatus('status=DRAFT')).not.toContain(id('pdf'));
    expect(await ofStatus('status=PUBLISHED')).toContain(id('pdf'));
    expect(await ofStatus('difficulty=HARD')).toContain(draft.id);
    expect(await ofStatus(`sectionId=${id('numbers')}&topicId=${id('addition')}`)).toEqual([
      id('pdf'),
    ]);
    expect(await ofStatus(`levelId=${id('level2')}`)).toEqual([]);
    expect(await ofStatus('type=ARTICLE')).toEqual([]);
    // `%` and `_` in a search are literal.
    expect(await ofStatus(`search=${encodeURIComponent('50%_off')}`)).toEqual([draft.id]);
    expect(await ofStatus(`search=${encodeURIComponent('%')}`)).toEqual([draft.id]);
    expect(await ofStatus('sort=title')).toHaveLength(body.data.length);
    expect((await call('GET', 'portalAdmin', `${ADMIN}?sort=password`)).statusCode).toBe(400);
  });

  // --- files ---------------------------------------------------------------------------------

  it('rejects files that are too large, unsupported or of the wrong kind', async () => {
    const material = await create();
    const attempt = (name: string, type: string, bytes: Buffer) =>
      upload('portalAdmin', material.id, name, type, bytes);

    expect(
      errorOf(
        await attempt('big.pdf', 'application/pdf', Buffer.concat([PDF, Buffer.alloc(3000)])),
        413,
      ).code,
    ).toBe('PAYLOAD_TOO_LARGE');
    // Unknown content or extension: 415.
    expect(
      errorOf(await attempt('run.exe', 'application/octet-stream', Buffer.from('MZ\x90\x00')), 415)
        .code,
    ).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(
      (await attempt('fake.pdf', 'application/pdf', Buffer.from('not a pdf at all'))).statusCode,
    ).toBe(415);
    // A recognised file that does not fit: 422.
    const video = errorOf(await attempt('clip.mp4', 'video/mp4', MP4), 422);
    expect(video.code).toBe('STUDY_MATERIAL_FILE_REJECTED');
    expect(video.details?.[0]?.field).toBe('file');
    // Extension, MIME type and bytes must agree.
    expect(errorOf(await attempt('a.docx', 'application/pdf', PDF), 422).code).toBe(
      'STUDY_MATERIAL_FILE_REJECTED',
    );
    expect(errorOf(await attempt('a.pdf', 'video/mp4', PDF), 422).code).toBe(
      'STUDY_MATERIAL_FILE_REJECTED',
    );
    expect(errorOf(await attempt('a.pdf', 'application/pdf', Buffer.alloc(0)), 422).code).toBe(
      'STUDY_MATERIAL_FILE_REJECTED',
    );
    // No file part, a wrong field name, and not multipart at all.
    expect(
      errorOf(
        await upload('portalAdmin', material.id, 'a.pdf', 'application/pdf', PDF, 'document'),
        422,
      ).code,
    ).toBe('STUDY_MATERIAL_FILE_REJECTED');
    expect(
      (await call('POST', 'portalAdmin', `${ADMIN}/${material.id}/file`, { file: 'x' })).statusCode,
    ).toBe(415);
    expect((await get(material.id)).hasSource).toBe(false);

    // Videos have their own, larger limit; a video file belongs to a VIDEO material.
    const clip = await create({ type: 'VIDEO' });
    const ok = data<Material>(await upload('portalAdmin', clip.id, 'clip.mp4', 'video/mp4', MP4));
    expect(ok).toMatchObject({ hasSource: true, contentType: 'video/mp4', fileName: 'clip.mp4' });
    expect(
      (
        await upload(
          'portalAdmin',
          clip.id,
          'big.mp4',
          'video/mp4',
          Buffer.concat([MP4, Buffer.alloc(5000)]),
        )
      ).statusCode,
    ).toBe(413);
    // A file for an article or a video link is refused.
    const article = await create({ type: 'ARTICLE' });
    expect(
      errorOf(await upload('portalAdmin', article.id, 'a.pdf', 'application/pdf', PDF), 422).code,
    ).toBe('STUDY_MATERIAL_FILE_REJECTED');
    // Wrong role, wrong tenant.
    expect((await upload('s1', material.id, 'a.pdf', 'application/pdf', PDF)).statusCode).toBe(403);
    expect(
      (await upload('portalAdminB', material.id, 'a.pdf', 'application/pdf', PDF)).statusCode,
    ).toBe(404);
  });

  it('replaces a file: the new object is stored and the old one is deleted', async () => {
    const storage = app.deps.integrations.storage;
    const oldKey = ids.pdfKey ?? '';
    const replaced = data<Material>(
      await upload('portalAdmin', id('pdf'), 'Sums v2.pdf', 'application/pdf', PDF_TWO),
    );
    expect(replaced).toMatchObject({ fileName: 'Sums v2.pdf', fileSize: PDF_TWO.byteLength });
    const row = await database.db
      .selectFrom('study_materials')
      .select('storage_key')
      .where('id', '=', id('pdf'))
      .executeTakeFirstOrThrow();
    expect(row.storage_key).not.toBe(oldKey);
    expect(await storage.getObject(oldKey)).toBeNull();
    expect(await storage.getObject(row.storage_key ?? '')).not.toBeNull();
    // The change applies to a published material at once.
    expect(replaced.status).toBe('PUBLISHED');
    expect(
      data<{ fileName: string }>(await call('GET', 's1', `${STUDENT}/${id('pdf')}/download`))
        .fileName,
    ).toBe('Sums v2.pdf');
    expect(
      auditEvents
        .filter((event) => event.action === 'study-materials.material.file-replaced')
        .at(-1)?.metadata,
    ).toMatchObject({
      replaced: true,
    });
  });

  // --- video links and articles --------------------------------------------------------------------

  it('sets and validates a video link, and serves it without a download', async () => {
    const link = await create({ type: 'VIDEO_LINK' });
    ids.link = link.id;
    const set = (videoUrl: string) =>
      call('POST', 'portalAdmin', `${ADMIN}/${link.id}/video`, {
        videoType: 'VIDEO_LINK',
        videoUrl,
      });
    for (const bad of [
      'javascript:alert(1)',
      'http://www.youtube.com/watch?v=abc',
      'https://evil.example/watch?v=abc',
      'https://user:pw@www.youtube.com/watch?v=abc',
    ]) {
      const error = errorOf(await set(bad), 422);
      expect(error.code, bad).toBe('STUDY_MATERIAL_VIDEO_URL_INVALID');
      expect(error.details?.[0]?.field).toBe('videoUrl');
    }
    expect(
      (
        await call('POST', 'portalAdmin', `${ADMIN}/${link.id}/video`, {
          videoType: 'FILE',
          videoUrl: 'x',
        })
      ).statusCode,
    ).toBe(400);
    // A PDF material takes no video link.
    expect(
      errorOf(
        await call('POST', 'portalAdmin', `${ADMIN}/${id('pdf')}/video`, {
          videoType: 'VIDEO_LINK',
          videoUrl: 'https://youtu.be/abc',
        }),
        422,
      ).code,
    ).toBe('STUDY_MATERIAL_VIDEO_URL_INVALID');

    expect(
      errorOf(await call('POST', 'portalAdmin', `${ADMIN}/${link.id}/publish`, {}), 422)
        .details?.[0]?.field,
    ).toBe('source');
    const done = data<Material>(await set('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
    expect(done).toMatchObject({
      hasSource: true,
      videoProvider: 'youtube',
      externalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    });
    const stored = await database.db
      .selectFrom('study_materials')
      .select('video_reference')
      .where('id', '=', link.id)
      .executeTakeFirstOrThrow();
    expect(stored.video_reference).toBe('dQw4w9WgXcQ');
    await publish(link.id);

    const opened = data<Detail>(await studentOpen('s1', link.id));
    expect(opened).toMatchObject({
      type: 'VIDEO_LINK',
      externalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      accessUrl: null,
      downloadAllowed: false,
    });
    expect(errorOf(await call('GET', 's1', `${STUDENT}/${link.id}/download`), 403).code).toBe(
      'STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED',
    );
    expect(auditEvents.map((event) => event.action)).toContain(
      'study-materials.material.video-set',
    );
  });

  it('sanitizes article content on every write', async () => {
    const dirty =
      '<h2 onclick="x()">Counting</h2><script>alert(1)</script><p>Read <a href="javascript:alert(1)">this</a>' +
      ' and <a href="https://example.com">that</a></p><iframe src="https://evil.example"></iframe>';
    const article = await create({ type: 'ARTICLE', content: dirty });
    ids.article = article.id;
    const detail = await get(article.id);
    expect(detail.hasSource).toBe(true);
    expect(detail.content).toBe(
      '<h2>Counting</h2><p>Read <a rel="noopener noreferrer">this</a> and <a href="https://example.com" rel="noopener noreferrer">that</a></p>',
    );
    // The list leaves the content out.
    const listed = data<Material[]>(
      await call('GET', 'portalAdmin', `${ADMIN}?type=ARTICLE&pageSize=100`),
    );
    expect(listed.find((item) => item.id === article.id)?.content).toBeUndefined();

    const updated = data<Material>(
      await call('PUT', 'portalAdmin', `${ADMIN}/${article.id}`, {
        expectedUpdatedAt: detail.updatedAt,
        content: '<p>Fresh <img src="http://x.example/a.png"><b onmouseover="y()">text</b></p>',
      }),
    );
    expect(updated.content).toBe('<p>Fresh <b>text</b></p>');
    await publish(article.id);
    const opened = data<Detail>(await studentOpen('s1', article.id));
    expect(opened.content).toBe('<p>Fresh <b>text</b></p>');
    expect(opened).toMatchObject({ accessUrl: null, externalUrl: null, downloadAllowed: false });
    expect(
      errorOf(await call('POST', 's1', `${STUDENT}/${article.id}/download`, {}), 403).code,
    ).toBe('STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED');
    // An article with no text is not publishable.
    const empty = await create({ type: 'ARTICLE', content: '<script>x()</script>' });
    expect((await get(empty.id)).hasSource).toBe(false);
    expect((await call('POST', 'portalAdmin', `${ADMIN}/${empty.id}/publish`, {})).statusCode).toBe(
      422,
    );
  });

  // --- download restriction -------------------------------------------------------------------------

  it('lets a student open but not download when downloading is switched off', async () => {
    const restricted = await publishedPdf({ downloadAllowed: false, title: `View only ${run}` });
    expect(restricted.downloadAllowed).toBe(false);
    const opened = data<Detail>(await studentOpen('s1', restricted.id));
    expect(opened.accessUrl).toMatch(/^mock-storage:\/\//);
    expect(opened.downloadAllowed).toBe(false);
    for (const method of ['GET', 'POST']) {
      const error = errorOf(
        await call(
          method,
          's1',
          `${STUDENT}/${restricted.id}/download`,
          method === 'POST' ? {} : undefined,
        ),
        403,
      );
      expect(error.code).toBe('STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED');
    }
    const denied = await database.db
      .selectFrom('study_material_downloads')
      .select('status')
      .where('material_id', '=', restricted.id)
      .execute();
    expect(denied.map((row) => row.status)).toEqual(['DENIED', 'DENIED']);
    const actions = await database.db
      .selectFrom('study_material_access_logs')
      .select('action')
      .where('material_id', '=', restricted.id)
      .execute();
    expect(actions.map((row) => row.action).sort()).toEqual([
      'DOWNLOAD_DENIED',
      'DOWNLOAD_DENIED',
      'VIEW',
    ]);
    // Switching it on applies at once.
    const detail = await get(restricted.id);
    data<Material>(
      await call('PUT', 'portalAdmin', `${ADMIN}/${restricted.id}`, {
        expectedUpdatedAt: detail.updatedAt,
        downloadAllowed: true,
      }),
    );
    expect((await call('GET', 's1', `${STUDENT}/${restricted.id}/download`)).statusCode).toBe(200);
  });

  // --- visibility -------------------------------------------------------------------------------------

  it('shows a SPECIFIC_CATEGORIES material only to the listed categories', async () => {
    const material = await publishedPdf({ title: `Junior only ${run}` });
    const patch = (payload: unknown, who = 'portalAdmin') =>
      call('PATCH', who, `${ADMIN}/${material.id}/visibility`, payload);
    expect(await studentIds('s2')).toContain(material.id);

    // Validation: needs categories; they must be active categories of the organization.
    expect(
      errorOf(await patch({ type: 'SPECIFIC_CATEGORIES', categoryIds: [] }), 422).details?.[0]
        ?.field,
    ).toBe('categoryIds');
    expect(
      errorOf(await patch({ type: 'SPECIFIC_CATEGORIES', categoryIds: [id('categoryB')] }), 422)
        .code,
    ).toBe('STUDY_MATERIAL_CLASSIFICATION_INVALID');
    expect(
      (await patch({ type: 'SPECIFIC_CATEGORIES', categoryIds: [id('inactiveCategory')] }))
        .statusCode,
    ).toBe(422);
    expect((await patch({ type: 'ALL_STUDENTS', categoryIds: [id('junior')] })).statusCode).toBe(
      422,
    );
    expect((await patch({ type: 'SOMETHING' })).statusCode).toBe(400);
    expect((await patch({ type: 'ALL_STUDENTS' }, 's1')).statusCode).toBe(403);
    expect((await patch({ type: 'ALL_STUDENTS' }, 'portalAdminB')).statusCode).toBe(404);
    expect((await get(material.id)).visibility.type).toBe('ALL_STUDENTS');

    const changed = data<Material>(
      await patch({ type: 'SPECIFIC_CATEGORIES', categoryIds: [id('junior')] }),
    );
    expect(changed.visibility).toMatchObject({
      type: 'SPECIFIC_CATEGORIES',
      categoryIds: [id('junior')],
      categories: [{ id: id('junior'), name: 'Category junior' }],
    });
    expect(await studentIds('s1')).toContain(material.id);
    expect(await studentIds('s3')).toContain(material.id);
    // The senior student cannot list it, open it or download it; the id is not probeable.
    expect(await studentIds('s2')).not.toContain(material.id);
    expect(errorOf(await studentOpen('s2', material.id), 404).code).toBe(
      'STUDY_MATERIAL_NOT_FOUND',
    );
    expect((await call('GET', 's2', `${STUDENT}/${material.id}/download`)).statusCode).toBe(404);
    // The filter options of the senior student do not mention it either.
    const filtered = await call(
      'GET',
      's2',
      `${STUDENT}?pageSize=100&search=${encodeURIComponent('Junior only')}`,
    );
    expect(filtered.json<Envelope<unknown[]>>().data).toEqual([]);

    const event = auditEvents
      .filter((item) => item.action === 'study-materials.material.visibility-changed')
      .at(-1);
    expect(event?.metadata).toMatchObject({
      previousType: 'ALL_STUDENTS',
      type: 'SPECIFIC_CATEGORIES',
      categoryIds: [id('junior')],
    });
    // Back to everyone replaces the category rows.
    data<Material>(await patch({ type: 'ALL_STUDENTS' }));
    expect(await studentIds('s2')).toContain(material.id);
    const left = await database.db
      .selectFrom('study_material_visibility_categories')
      .select('category_id')
      .where('material_id', '=', material.id)
      .execute();
    expect(left).toEqual([]);
  });

  it('shows a NON_QUALIFIED_STUDENTS material to students who have not qualified for the level', async () => {
    const material = await publishedPdf({ title: `Practice for level 1 ${run}` });
    const patch = (payload: unknown, target = material.id) =>
      call('PATCH', 'portalAdmin', `${ADMIN}/${target}/visibility`, payload);
    data<Material>(await patch({ type: 'NON_QUALIFIED_STUDENTS' }));
    await qualify('s1', 'level1', 'junior');

    // s1 qualified for level 1: hidden. s2 never attempted: visible.
    expect(await studentIds('s1')).not.toContain(material.id);
    expect(errorOf(await studentOpen('s1', material.id), 404).code).toBe(
      'STUDY_MATERIAL_NOT_FOUND',
    );
    expect((await call('POST', 's1', `${STUDENT}/${material.id}/download`, {})).statusCode).toBe(
      404,
    );
    expect(await studentIds('s2')).toContain(material.id);
    expect((await studentOpen('s2', material.id)).statusCode).toBe(200);

    // The material's level decides: qualified for level 1 does not hide a level 2 material.
    const second = await publishedPdf({ levelId: id('level2'), title: `Practice level 2 ${run}` });
    data<Material>(await patch({ type: 'NON_QUALIFIED_STUDENTS' }, second.id));
    expect(await studentIds('s1')).toContain(second.id);

    // The target level must be set, now and for any later change.
    const noLevel = await create({ levelId: null, categoryId: null });
    expect(
      errorOf(await patch({ type: 'NON_QUALIFIED_STUDENTS' }, noLevel.id), 422).details?.[0]?.field,
    ).toBe('levelId');
    const detail = await get(material.id);
    expect(
      errorOf(
        await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
          expectedUpdatedAt: detail.updatedAt,
          levelId: null,
        }),
        422,
      ).code,
    ).toBe('STUDY_MATERIAL_CLASSIFICATION_INVALID');
  });

  it('narrows a material to one school', async () => {
    const material = await publishedPdf({ title: `School two only ${run}` });
    await database.db
      .updateTable('study_materials')
      .set({ school_id: id('school2') })
      .where('id', '=', material.id)
      .execute();
    expect(await studentIds('s3')).toContain(material.id);
    expect(await studentIds('s1')).not.toContain(material.id);
    expect((await studentOpen('s1', material.id)).statusCode).toBe(404);
    expect((await studentOpen('s3', material.id)).statusCode).toBe(200);
  });

  // --- update, conflicts ---------------------------------------------------------------------------

  it('rejects a stale update and locks the type once the material has a source', async () => {
    const material = await create({ title: `Versioned ${run}` });
    const first = await get(material.id);
    const changed = data<Material>(
      await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
        expectedUpdatedAt: first.updatedAt,
        title: `Versioned again ${run}`,
        difficulty: 'MEDIUM',
        sectionId: id('logic'),
        topicId: id('patterns'),
      }),
    );
    expect(changed).toMatchObject({
      title: `Versioned again ${run}`,
      difficulty: 'MEDIUM',
      topic: { id: id('patterns') },
    });
    expect(changed.updatedAt).not.toBe(first.updatedAt);
    // The first version of the form is now stale.
    const stale = errorOf(
      await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
        expectedUpdatedAt: first.updatedAt,
        title: 'Lost update',
      }),
      409,
    );
    expect(stale.code).toBe('STUDY_MATERIAL_CONFLICT');
    expect((await get(material.id)).title).toBe(`Versioned again ${run}`);

    // The type can change while there is no source; not after.
    const asArticle = data<Material>(
      await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
        expectedUpdatedAt: changed.updatedAt,
        type: 'WORKSHEET',
      }),
    );
    expect(asArticle.type).toBe('WORKSHEET');
    data<Material>(await upload('portalAdmin', material.id, 'w.pdf', 'application/pdf', PDF));
    const sourced = await get(material.id);
    expect(
      errorOf(
        await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
          expectedUpdatedAt: sourced.updatedAt,
          type: 'PDF',
        }),
        409,
      ).code,
    ).toBe('STUDY_MATERIAL_TYPE_LOCKED');

    // Validation of the body and the classification on update.
    const put = (payload: Record<string, unknown>) =>
      call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
        expectedUpdatedAt: sourced.updatedAt,
        ...payload,
      });
    expect((await put({})).statusCode).toBe(400);
    const current = await get(material.id);
    expect(
      (await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, { title: 'No version' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
          expectedUpdatedAt: current.updatedAt,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
          expectedUpdatedAt: current.updatedAt,
          title: '   ',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      errorOf(
        await call('PUT', 'portalAdmin', `${ADMIN}/${material.id}`, {
          expectedUpdatedAt: current.updatedAt,
          topicId: id('addition'),
        }),
        422,
      ).details?.[0]?.field,
    ).toBe('topicId');
    expect(
      (
        await call('PUT', 'portalAdmin', `${ADMIN}/${randomUUID()}`, {
          expectedUpdatedAt: current.updatedAt,
          title: 'x',
        })
      ).statusCode,
    ).toBe(404);
    expect(auditEvents.map((event) => event.action)).toContain('study-materials.material.updated');
  });

  it('re-validates a published material when it is edited', async () => {
    const live = await publishedPdf({ title: `Live ${run}` });
    const detail = await get(live.id);
    const error = errorOf(
      await call('PUT', 'portalAdmin', `${ADMIN}/${live.id}`, {
        expectedUpdatedAt: detail.updatedAt,
        categoryId: null,
      }),
      422,
    );
    expect(error.code).toBe('STUDY_MATERIAL_NOT_PUBLISHABLE');
    expect(error.details?.map((item) => item.field)).toContain('categoryId');
    expect((await get(live.id)).category).not.toBeNull();
    // A harmless edit applies at once.
    data<Material>(
      await call('PUT', 'portalAdmin', `${ADMIN}/${live.id}`, {
        expectedUpdatedAt: detail.updatedAt,
        title: `Live, renamed ${run}`,
      }),
    );
    expect(data<Detail & { title: string }>(await studentOpen('s1', live.id)).title).toBe(
      `Live, renamed ${run}`,
    );
  });

  // --- status changes ---------------------------------------------------------------------------------

  it('unpublishes, archives and restores', async () => {
    const live = await publishedPdf({ title: `Lifecycle ${run}` });
    expect((await studentOpen('s1', live.id)).statusCode).toBe(200);

    const unpublished = data<Material>(
      await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/unpublish`, {}),
    );
    expect(unpublished.status).toBe('DRAFT');
    expect((await studentOpen('s1', live.id)).statusCode).toBe(404);
    const flag = await database.db
      .selectFrom('study_materials')
      .select('is_published')
      .where('id', '=', live.id)
      .executeTakeFirstOrThrow();
    expect(flag.is_published).toBe(false);

    await publish(live.id);
    const archived = data<Material>(
      await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/archive`, {}),
    );
    expect(archived).toMatchObject({ status: 'ARCHIVED', allowedActions: ['RESTORE', 'PREVIEW'] });
    // Archived materials leave the student library and reject open and download.
    expect(await studentIds('s1', `&search=${encodeURIComponent('Lifecycle')}`)).toEqual([]);
    expect(errorOf(await studentOpen('s1', live.id), 404).code).toBe('STUDY_MATERIAL_NOT_FOUND');
    expect((await call('GET', 's1', `${STUDENT}/${live.id}/download`)).statusCode).toBe(404);
    // ... but not the admin list, and the row is never deleted.
    const listed = data<Material[]>(
      await call('GET', 'portalAdmin', `${ADMIN}?status=ARCHIVED&pageSize=100`),
    );
    expect(listed.map((item) => item.id)).toContain(live.id);
    const row = await database.db
      .selectFrom('study_materials')
      .select(['archived_at', 'status'])
      .where('id', '=', live.id)
      .executeTakeFirstOrThrow();
    expect(row.archived_at).not.toBeNull();

    // An archived material cannot be published, edited or given a file.
    expect(
      errorOf(await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/publish`, {}), 409).code,
    ).toBe('STUDY_MATERIAL_ARCHIVED');
    expect(
      errorOf(
        await call('PUT', 'portalAdmin', `${ADMIN}/${live.id}`, {
          expectedUpdatedAt: archived.updatedAt,
          title: 'x',
        }),
        409,
      ).code,
    ).toBe('STUDY_MATERIAL_ARCHIVED');
    expect(
      errorOf(await upload('portalAdmin', live.id, 'a.pdf', 'application/pdf', PDF), 409).code,
    ).toBe('STUDY_MATERIAL_ARCHIVED');
    expect(
      (await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/unpublish`, {})).statusCode,
    ).toBe(409);
    // Archiving again is harmless.
    expect((await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/archive`, {})).statusCode).toBe(
      200,
    );

    const restored = data<Material>(
      await call('POST', 'portalAdmin', `${ADMIN}/${live.id}/restore`, {}),
    );
    expect(restored).toMatchObject({ status: 'DRAFT' });
    expect((await studentOpen('s1', live.id)).statusCode).toBe(404);
    expect((await publish(live.id)).status).toBe('PUBLISHED');
    expect((await studentOpen('s1', live.id)).statusCode).toBe(200);

    const actions = auditEvents.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'study-materials.material.unpublished',
        'study-materials.material.archived',
        'study-materials.material.restored',
      ]),
    );
  });

  it('previews what a student would get, without logging', async () => {
    const draft = await create({ type: 'ARTICLE', content: '<p>Preview me</p>' });
    const preview = data<{
      accessUrl: string | null;
      content: string | null;
      externalUrl: string | null;
      expiresAt: string | null;
    }>(await call('GET', 'portalAdmin', `${ADMIN}/${draft.id}/preview`));
    expect(preview).toEqual({
      accessUrl: null,
      content: '<p>Preview me</p>',
      externalUrl: null,
      expiresAt: null,
    });
    const file = data<{ accessUrl: string | null; expiresAt: string | null }>(
      await call('GET', 'portalAdmin', `${ADMIN}/${id('pdf')}/preview`),
    );
    expect(file.accessUrl).toMatch(/^mock-storage:\/\//);
    expect(file.expiresAt).not.toBeNull();
    expect((await call('GET', 's1', `${ADMIN}/${id('pdf')}/preview`)).statusCode).toBe(403);
    expect((await call('GET', 'portalAdminB', `${ADMIN}/${id('pdf')}/preview`)).statusCode).toBe(
      404,
    );
  });

  // --- tenancy ------------------------------------------------------------------------------------------

  it("treats another organization's material as not found", async () => {
    const material = id('pdf');
    expect(errorOf(await call('GET', 'portalAdminB', `${ADMIN}/${material}`), 404).code).toBe(
      'STUDY_MATERIAL_NOT_FOUND',
    );
    const detail = await get(material);
    for (const [method, path, payload] of [
      ['PUT', '', { expectedUpdatedAt: detail.updatedAt, title: 'x' }],
      ['POST', '/publish', {}],
      ['POST', '/unpublish', {}],
      ['POST', '/archive', {}],
      ['POST', '/restore', {}],
      ['PATCH', '/visibility', { type: 'ALL_STUDENTS' }],
      ['POST', '/video', { videoType: 'VIDEO_LINK', videoUrl: 'https://youtu.be/abc' }],
    ] as const) {
      expect(
        (await call(method, 'portalAdminB', `${ADMIN}/${material}${path}`, payload)).statusCode,
        `${method} ${path}`,
      ).toBe(404);
    }
    // Another organization's list shows none of it; its student cannot open or download it.
    const listed = data<Material[]>(await call('GET', 'portalAdminB', `${ADMIN}?pageSize=100`));
    expect(listed).toEqual([]);
    expect(await studentIds('sB')).toEqual([]);
    expect((await studentOpen('sB', material)).statusCode).toBe(404);
    expect((await call('GET', 'sB', `${STUDENT}/${material}/download`)).statusCode).toBe(404);
    // Classification from another organization is refused.
    expect(
      (
        await call('POST', 'portalAdminB', ADMIN, {
          title: 'Cross',
          type: 'PDF',
          levelId: id('level1'),
        })
      ).statusCode,
    ).toBe(422);
    // The original is untouched.
    expect((await get(material)).status).toBe('PUBLISHED');
  });

  it('keeps unknown ids and malformed ids out of the way', async () => {
    expect((await call('GET', 'portalAdmin', `${ADMIN}/${randomUUID()}`)).statusCode).toBe(404);
    expect((await call('GET', 'portalAdmin', `${ADMIN}/not-a-uuid`)).statusCode).toBe(400);
    expect((await studentOpen('s1', randomUUID())).statusCode).toBe(404);
    expect((await call('GET', 's1', `${STUDENT}/not-a-uuid`)).statusCode).toBe(400);
  });

  it('keeps the dashboard and practice material lists to materials for everyone', async () => {
    const open = await publishedPdf({ title: `Dashboard open ${run}` });
    const restricted = await publishedPdf({ title: `Dashboard restricted ${run}` });
    data<Material>(
      await call('PATCH', 'portalAdmin', `${ADMIN}/${restricted.id}/visibility`, {
        type: 'SPECIFIC_CATEGORIES',
        categoryIds: [id('senior')],
      }),
    );
    // The student dashboard's own query keeps working and skips restricted materials.
    const shown = await new StudentDashboardRepository(database.db).listStudyMaterials(
      { organizationId: orgA, schoolId: id('school1'), categoryId: id('junior') },
      id('level1'),
      null,
      100,
    );
    const shownIds = shown.map((row) => row.id);
    expect(shownIds).toContain(open.id);
    expect(shownIds).not.toContain(restricted.id);
  });
});

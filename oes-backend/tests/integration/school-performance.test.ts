import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import ExcelJS from 'exceljs';
import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { BackgroundJob } from '../../src/common/jobs/polling-worker.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { schoolPerformanceModule } from '../../src/modules/school-performance/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * School Performance Comparison (ADR 0019) against PostgreSQL. Set TEST_DATABASE_URL to enable.
 *
 * Organization A — levels 1, 2, 3 (all active), category J (and an empty category K).
 * Exams (all started): E1 level 1 (sections Algebra/Geometry), E2 level 2, E3 level 3.
 *
 * | School        | E1 best published results                    | other                          |
 * | ------------- | -------------------------------------------- | ------------------------------ |
 * | A1 Green      | 90 80 70 60, s5: 40 then 60 (two attempts);  | s1: E2 80, E3 70; one absent   |
 * |               | s6 PROVISIONAL 99 (sat, not a result)        | 2 active admins, 1 suspended   |
 * | A2 Lake       | 80 80 60 50 40 + DISQUALIFIED 30; Geometry 0 | 1 admin                        |
 * | A3 Old        | 100 ×5 (inactive school)                     |                                |
 * | A4 Zeta       | 50 ×5, Algebra only (Geometry = no data)     |                                |
 * | A5 Small      | 100 ×3 (below the minimum sample)            |                                |
 * | A6 Quiet      | nothing                                      | no admin                       |
 *
 * Organization B: B1 with five results of 95; none of it may appear for A.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/organization-admin/school-performance';
const SHARED = '/api/v1/school-admin/shared-performance-reports';
const TZ = 'Asia/Kolkata';
const HOUR = 3_600_000;

interface Envelope<T> {
  data: T;
}

interface Figures {
  registered: number;
  appeared: number;
  absent: number;
  participationRate: number | null;
  results: number;
  passed: number;
  failed: number;
  passRate: number | null;
  averageScore: number | null;
  qualifiers: number;
}

interface RankingItem {
  rank: number | null;
  status: string;
  school: { id: string; name: string };
  value: number | null;
  sampleSize: number;
  minimumSample: number;
  figures: Figures;
}

interface Rankings {
  metric: { metric: string; definition: string };
  rankedSchools: number;
  participatingSchools: number;
  items: RankingItem[];
  page: { total: number };
}

interface Rank {
  rank: number | null;
  status: string;
  value: number | null;
  sampleSize: number;
  rankedSchools: number;
}

type Ranks = Record<'AVERAGE_SCORE' | 'PASS_RATE' | 'QUALIFIERS' | 'PARTICIPATION', Rank>;

interface Cell {
  section: string;
  average: number | null;
  students: number;
}

interface Line {
  whole: { average: number | null; students: number };
  cells: Cell[];
}

interface Heatmap {
  sections: string[];
  organization: Line;
  schools: (Line & { school: { id: string; name: string } })[];
}

interface LevelQualifiers {
  level: { sequence: number };
  nextLevel: { sequence: number } | null;
  studentsWithResults: number;
  qualifiers: number;
  qualificationRate: number | null;
}

interface Detail {
  school: { id: string; isActive: boolean };
  figures: Figures;
  ranks: Ranks;
  qualifiersByLevel: LevelQualifiers[];
  organization: { averageScore: number | null; passRate: number | null };
  exams: { exam: { id: string }; results: number; averageScore: number | null }[];
  sections: { names: string[]; school: Line; organization: Line } | null;
  sectionsUnavailableReason: string | null;
}

interface Comparison {
  sections: string[] | null;
  sectionsUnavailableReason: string | null;
  schools: {
    school: { id: string };
    figures: Figures;
    ranks: Ranks;
    sections: Line | null;
  }[];
}

interface ExportDto {
  id: string;
  status: string;
  fileName: string | null;
  rowCount: number | null;
  downloadAvailable: boolean;
  error: { code: string } | null;
}

interface Share {
  id: string;
  school: { id: string };
  message: string | null;
  sharedBy: { id: string | null; name: string | null };
  recipients: { id: string; email: string; deliveryStatus: string; viewedAt: string | null }[];
  report: Detail;
}

/** RFC 4180 parser for the test (quotes, doubled quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] ?? '';
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\r') continue;
    else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe.skipIf(!url)('School Performance Comparison API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  const emails: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let job: BackgroundJob;
  let auditEvents: { action: string; outcome: string; metadata?: Record<string, unknown> }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';

  async function createSchool(organizationId: string, name: string, isActive = true) {
    const row = await database.db
      .insertInto('schools')
      .values({ organization_id: organizationId, name: `${name} ${run}`, is_active: isActive })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createCategory(organizationId: string, code: string) {
    const row = await database.db
      .insertInto('student_categories')
      .values({
        organization_id: organizationId,
        code: `${code}-${run}`,
        name: `Category ${code}`,
        min_age: 5,
        max_age: 18,
        min_grade: 1,
        max_grade: 12,
        priority: 1,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createLevel(organizationId: string, sequenceNo: number) {
    const row = await database.db
      .insertInto('exam_levels')
      .values({
        organization_id: organizationId,
        code: `L${String(sequenceNo)}-${run}`,
        name: `Level ${String(sequenceNo)}`,
        sequence: sequenceNo,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createUser(
    role: Role,
    organizationId: string,
    options: {
      schoolId?: string | null;
      categoryId?: string | null;
      status?: 'ACTIVE' | 'SUSPENDED';
      displayName?: string;
    } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const schoolId = options.schoolId ?? null;
    const email = `school.perf.${run}.${n}@example.com`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.SCHOOL_ADMIN || role === ROLES.STUDENT ? schoolId : null,
        email,
        mobile: `+916${run}${n}`,
        password_hash: 'scrypt$unused',
        status: options.status ?? 'ACTIVE',
        display_name: options.displayName ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    emails[user.id] = email;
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
          school_id: schoolId,
          full_name: `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: 9,
          gender: 'PREFER_NOT_TO_SAY',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: options.categoryId ?? null,
          category_status: options.categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: options.categoryId ? null : 'NO_MATCHING_CATEGORY',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant:
        role === ROLES.STUDENT
          ? null
          : { organizationId, schoolId: role === ROLES.SCHOOL_ADMIN ? schoolId : null },
      expiresAt: new Date(Date.now() + HOUR),
    };
  }

  async function createExam(
    organizationId: string,
    categoryId: string,
    levelId: string,
    code: string,
    startsInHours: number,
  ) {
    const startsAt = new Date(Date.now() + startsInHours * HOUR);
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: organizationId,
        category_id: categoryId,
        exam_level_id: levelId,
        code: `${code}-${run}`,
        title: `Exam ${code}`,
        status: 'CLOSED',
        starts_at: startsAt,
        ends_at: new Date(startsAt.getTime() + 2 * HOUR),
        duration_minutes: 60,
        total_marks: 100,
        pass_marks: 50,
        published_at: new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function register(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations
        (organization_id, school_id, exam_id, student_id, status, confirmed_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, 'CONFIRMED', now())
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function attempt(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    registrationId: string,
    attemptNumber = 1,
  ) {
    const { rows } = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         expires_at, submitted_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${registrationId},
        ${attemptNumber}, 'SUBMITTED', now() + interval '1 hour', now())
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  interface ResultSpec {
    percentage: number;
    status?: 'PUBLISHED' | 'PROVISIONAL';
    outcome?: 'PASS' | 'FAIL' | 'DISQUALIFIED';
    /** Marks out of 50 per section. */
    sections?: Record<string, number>;
  }

  async function result(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    attemptId: string,
    spec: ResultSpec,
  ) {
    const status = spec.status ?? 'PUBLISHED';
    const outcome = spec.outcome ?? (spec.percentage >= 50 ? 'PASS' : 'FAIL');
    const { rows } = await sql<{ id: string }>`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status, published_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${attemptId}, 100,
        ${spec.percentage}, ${spec.percentage}, ${outcome}, ${status},
        ${status === 'PUBLISHED' ? new Date() : null})
      returning id
    `.execute(database.db);
    const resultId = rows[0]?.id ?? '';
    for (const [section, marks] of Object.entries(spec.sections ?? {})) {
      await sql`
        insert into result_section_scores (result_id, section, total_marks, marks_obtained)
        values (${resultId}, ${section}, 50, ${marks})
      `.execute(database.db);
    }
    return resultId;
  }

  /** A student of `schoolId` registered for `examId`; each spec is one attempt with a result. */
  async function student(
    organizationId: string,
    schoolId: string,
    examId: string,
    attempts: ResultSpec[],
    existingStudentId?: string,
  ) {
    const studentId =
      existingStudentId ??
      (
        await createUser(ROLES.STUDENT, organizationId, {
          schoolId,
          categoryId: organizationId === orgB ? id('catB') : id('cat'),
        })
      ).userId;
    const registrationId = await register(organizationId, schoolId, examId, studentId);
    let number = 0;
    for (const spec of attempts) {
      number += 1;
      const attemptId = await attempt(
        organizationId,
        schoolId,
        examId,
        studentId,
        registrationId,
        number,
      );
      await result(organizationId, schoolId, examId, studentId, attemptId, spec);
    }
    return studentId;
  }

  /** Both sections at the result's percentage. */
  const even = (percentage: number): ResultSpec => ({
    percentage,
    sections: { Algebra: percentage / 2, Geometry: percentage / 2 },
  });

  const headers = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const get = (who: string | null, path: string, base = BASE) =>
    app.inject({ method: 'GET', url: `${base}${path}`, headers: headers(who) });
  const post = (who: string | null, path: string, payload: unknown) =>
    app.inject({ method: 'POST', url: `${BASE}${path}`, headers: headers(who), payload });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) =>
    response.json<{ error: { code: string; details?: { field: string }[] } }>().error;
  const fieldOf = async (who: string, path: string) => {
    const response = await get(who, path);
    expect(response.statusCode, `${path} ${response.body}`).toBe(400);
    return errorOf(response).details?.[0]?.field;
  };
  const outbox = () => {
    const { email } = app.deps.integrations;
    if (!(email instanceof MockEmailProvider)) throw new Error('expected the mock email adapter');
    return email.outbox;
  };
  const byName = <T extends { school: { id: string } }>(items: readonly T[], key: string) =>
    items.find((item) => item.school.id === id(key));

  async function drain() {
    let guard = 0;
    while ((await job.runOnce()) && guard < 50) guard += 1;
  }

  /** Raw bytes of a download (the shared inject helper decodes bodies as text). */
  async function download(who: string, exportId: string) {
    await get(who, '/options'); // makes sure the server is listening
    const { port } = app.server.address() as AddressInfo;
    return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const request = http.get(
          {
            host: '127.0.0.1',
            port,
            path: `${BASE}/exports/${exportId}/download`,
            headers: headers(who),
            agent: false,
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () => {
              resolve({
                status: response.statusCode ?? 0,
                headers: response.headers,
                body: Buffer.concat(chunks),
              });
            });
            response.on('error', reject);
          },
        );
        request.on('error', reject);
      },
    );
  }

  async function sheetRows(body: Buffer): Promise<string[][]> {
    const workbook = new ExcelJS.Workbook();
    // exceljs types `load` with an older Buffer type than @types/node now uses.
    await workbook.xlsx.load(body as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.getWorksheet('Report');
    const rows: string[][] = [];
    sheet?.eachRow({ includeEmpty: true }, (row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(
        values.map((value) =>
          typeof value === 'string' || typeof value === 'number' ? String(value) : '',
        ),
      );
    });
    return rows;
  }

  async function exportAndDownload(body: unknown) {
    const created = data<ExportDto>(await post('orgAdminA', '/exports', body), 202);
    expect(created.status).toBe('PENDING');
    await drain();
    const done = data<ExportDto>(await get('orgAdminA', `/exports/${created.id}`));
    expect(done.status, JSON.stringify(done.error)).toBe('COMPLETED');
    const file = await download('orgAdminA', created.id);
    expect(file.status).toBe(200);
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.headers['content-disposition']).toContain(done.fileName ?? 'missing');
    return { created: done, file };
  }

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      PUBLIC_SITE_TIME_ZONE: TZ,
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);
    ids.cat = await createCategory(orgA, 'J');
    ids.catK = await createCategory(orgA, 'K');
    ids.catB = await createCategory(orgB, 'B');
    ids.level1 = await createLevel(orgA, 1);
    ids.level2 = await createLevel(orgA, 2);
    ids.level3 = await createLevel(orgA, 3);
    ids.levelB = await createLevel(orgB, 1);
    ids.a1 = await createSchool(orgA, 'Green');
    ids.a2 = await createSchool(orgA, 'Lake');
    ids.a3 = await createSchool(orgA, 'Old', false);
    ids.a4 = await createSchool(orgA, 'Zeta');
    ids.a5 = await createSchool(orgA, 'Small');
    ids.a6 = await createSchool(orgA, 'Quiet');
    ids.b1 = await createSchool(orgB, 'Other');

    ids.e1 = await createExam(orgA, id('cat'), id('level1'), 'E1', -48);
    ids.e2 = await createExam(orgA, id('cat'), id('level2'), 'E2', -24);
    ids.e3 = await createExam(orgA, id('cat'), id('level3'), 'E3', -12);
    ids.eB = await createExam(orgB, id('catB'), id('levelB'), 'EB', -48);

    principals.set(
      'orgAdminA',
      await createUser(ROLES.ORGANIZATION_ADMIN, orgA, { displayName: 'Olga Admin' }),
    );
    principals.set('orgAdminB', await createUser(ROLES.ORGANIZATION_ADMIN, orgB));
    principals.set('portalAdminA', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set(
      'adminA1',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a1'), displayName: 'Asha' }),
    );
    principals.set(
      'adminA1b',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a1'), displayName: 'Bela' }),
    );
    principals.set(
      'adminA1Suspended',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a1'), status: 'SUSPENDED' }),
    );
    principals.set('adminA2', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a2') }));
    principals.set('adminA3', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a3') }));
    principals.set('adminB1', await createUser(ROLES.SCHOOL_ADMIN, orgB, { schoolId: id('b1') }));
    principals.set('studentA', await createUser(ROLES.STUDENT, orgA, { schoolId: id('a1') }));

    // A1: E1 90 80 70 60; s5 fails (40) then passes (60); s6 PROVISIONAL; one absent.
    // s1 also passes E2 (80, level 2 → qualifies for 3) and E3 (70, top level → nothing).
    const a1 = id('a1');
    const s1 = await student(orgA, a1, id('e1'), [even(90)]);
    for (const percentage of [80, 70, 60]) await student(orgA, a1, id('e1'), [even(percentage)]);
    await student(orgA, a1, id('e1'), [even(40), even(60)]);
    await student(orgA, a1, id('e1'), [{ ...even(99), status: 'PROVISIONAL' }]);
    const absent = await createUser(ROLES.STUDENT, orgA, { schoolId: a1, categoryId: id('cat') });
    await register(orgA, a1, id('e1'), absent.userId);
    await student(orgA, a1, id('e2'), [{ percentage: 80 }], s1);
    await student(orgA, a1, id('e3'), [{ percentage: 70 }], s1);

    // A2: Algebra at the percentage, Geometry 0 marks; one DISQUALIFIED (published) result.
    const a2 = id('a2');
    for (const percentage of [80, 80, 60, 50, 40]) {
      await student(orgA, a2, id('e1'), [
        { percentage, sections: { Algebra: percentage / 2, Geometry: 0 } },
      ]);
    }
    await student(orgA, a2, id('e1'), [
      { percentage: 30, outcome: 'DISQUALIFIED', sections: { Algebra: 15, Geometry: 0 } },
    ]);

    for (let i = 0; i < 5; i += 1) await student(orgA, id('a3'), id('e1'), [{ percentage: 100 }]);
    for (let i = 0; i < 5; i += 1) {
      await student(orgA, id('a4'), id('e1'), [{ percentage: 50, sections: { Algebra: 25 } }]);
    }
    for (let i = 0; i < 3; i += 1) await student(orgA, id('a5'), id('e1'), [{ percentage: 100 }]);

    for (let i = 0; i < 5; i += 1) {
      await student(orgB, id('b1'), id('eB'), [{ percentage: 95, sections: { Algebra: 45 } }]);
    }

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
    const first = schoolPerformanceModule.jobs?.(app.deps)[0];
    if (!first) throw new Error('school-performance registers no job');
    job = first;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access and validation ----------------------------------------------------------------

  it('answers 401 without a session and 403 to every role but Organization Admin', async () => {
    for (const path of ['/options', '/rankings', `/schools/${id('a1')}`, '/exports', '/shares']) {
      expect((await get(null, path)).statusCode, path).toBe(401);
      for (const who of ['portalAdminA', 'adminA1', 'studentA']) {
        expect((await get(who, path)).statusCode, `${who} ${path}`).toBe(403);
      }
    }
    expect((await get(null, '', SHARED)).statusCode).toBe(401);
    for (const who of ['orgAdminA', 'portalAdminA', 'studentA']) {
      expect((await get(who, '', SHARED)).statusCode, who).toBe(403);
    }
  });

  it('rejects unknown parameters and ids from another organization', async () => {
    expect((await get('orgAdminA', '/rankings?organizationId=x')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/rankings?examCycleId=x')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/rankings?metric=POPULARITY')).statusCode).toBe(400);
    expect(await fieldOf('orgAdminA', `/rankings?examId=${id('eB')}`)).toBe('examId');
    expect(await fieldOf('orgAdminA', `/rankings?categoryId=${id('catB')}`)).toBe('categoryId');
    expect(await fieldOf('orgAdminA', `/rankings?examLevelId=${id('levelB')}`)).toBe('examLevelId');
    expect(await fieldOf('orgAdminA', `/rankings?schoolId=${id('b1')}`)).toBe('schoolId');
    expect(
      await fieldOf('orgAdminA', `/rankings?examId=${id('e2')}&examLevelId=${id('level1')}`),
    ).toBe('examId');
  });

  it('lists only its own options and says the exam cycle filter is not available', async () => {
    const options = data<{
      schools: { id: string }[];
      exams: { id: string }[];
      metrics: { metric: string; minimumSample: number }[];
      compare: { min: number; max: number };
      filters: { examCycle: { available: boolean; reason: string } };
    }>(await get('orgAdminA', '/options'));
    expect(options.schools.map((s) => s.id).sort()).toEqual(
      ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(id).sort(),
    );
    expect(options.exams.map((e) => e.id)).not.toContain(id('eB'));
    expect(options.metrics.map((m) => [m.metric, m.minimumSample])).toEqual([
      ['AVERAGE_SCORE', 5],
      ['PASS_RATE', 5],
      ['QUALIFIERS', 5],
      ['PARTICIPATION', 5],
    ]);
    expect(options.compare).toEqual({ min: 2, max: 10 });
    expect(options.filters.examCycle).toEqual({ available: false, reason: 'NOT_IMPLEMENTED' });
  });

  // --- rankings ------------------------------------------------------------------------------

  const ranking = async (metric: string, query = '') =>
    data<Rankings>(await get('orgAdminA', `/rankings?metric=${metric}${query}`));
  const lines = (result: Rankings) =>
    result.items.map((item) => [item.school.id, item.rank, item.status, item.value]);

  it('ranks by average score: best published result per student and exam, no double count', async () => {
    const result = await ranking('AVERAGE_SCORE');
    // A1: 90 80 70 60 60 (best of 40/60) + E2 80 + E3 70 = 510 / 7. Provisional 99 never counts.
    // A2: (80+80+60+50+40+30) / 6, the disqualified result included. A3 inactive, A6 silent.
    expect(lines(result)).toEqual([
      [id('a1'), 1, 'RANKED', 72.86],
      [id('a2'), 2, 'RANKED', 56.67],
      [id('a4'), 3, 'RANKED', 50],
      [id('a5'), null, 'INSUFFICIENT_DATA', 100],
    ]);
    expect(result.rankedSchools).toBe(3);
    expect(result.participatingSchools).toBe(4);
    const a1 = byName(result.items, 'a1');
    expect(a1?.figures).toEqual({
      registered: 9,
      appeared: 8,
      absent: 1,
      participationRate: 88.9,
      results: 7,
      passed: 7,
      failed: 0,
      passRate: 100,
      averageScore: 72.86,
      qualifiers: 6,
    });
    expect(byName(result.items, 'a2')?.figures).toMatchObject({ results: 6, passed: 4 });
    expect(byName(result.items, 'a5')).toMatchObject({ sampleSize: 3, minimumSample: 5 });
  });

  it('shares ranks on ties (competition ranking) for pass rate and participation', async () => {
    expect(lines(await ranking('PASS_RATE'))).toEqual([
      [id('a1'), 1, 'RANKED', 100],
      [id('a4'), 1, 'RANKED', 100],
      [id('a2'), 3, 'RANKED', 66.7],
      [id('a5'), null, 'INSUFFICIENT_DATA', 100],
    ]);
    expect(lines(await ranking('PARTICIPATION'))).toEqual([
      [id('a2'), 1, 'RANKED', 100],
      [id('a4'), 1, 'RANKED', 100],
      [id('a1'), 3, 'RANKED', 88.9],
      [id('a5'), null, 'INSUFFICIENT_DATA', 100],
    ]);
  });

  it('counts qualifiers once per student and level, never from the top level', async () => {
    // A1: five pass level 1, s1 passes level 2 (→ 3) and level 3 (nothing higher).
    expect(lines(await ranking('QUALIFIERS'))).toEqual([
      [id('a1'), 1, 'RANKED', 6],
      [id('a4'), 2, 'RANKED', 5],
      [id('a2'), 3, 'RANKED', 4],
      [id('a5'), null, 'INSUFFICIENT_DATA', 3],
    ]);
  });

  it('filters by level and shows one school line on request; organization B sees only its own', async () => {
    const level2 = await ranking('AVERAGE_SCORE', `&examLevelId=${id('level2')}`);
    expect(lines(level2)).toEqual([[id('a1'), null, 'INSUFFICIENT_DATA', 80]]);
    const one = await ranking('PASS_RATE', `&schoolId=${id('a4')}`);
    expect(lines(one)).toEqual([[id('a4'), 1, 'RANKED', 100]]);
    expect(one.rankedSchools).toBe(3);
    const b = data<Rankings>(await get('orgAdminB', '/rankings'));
    expect(lines(b)).toEqual([[id('b1'), 1, 'RANKED', 95]]);
  });

  // --- heatmap -------------------------------------------------------------------------------

  it('builds the section heatmap of one exam; no data is null, never 0', async () => {
    const heatmap = data<Heatmap>(
      await get('orgAdminA', `/section-performance?examId=${id('e1')}`),
    );
    expect(heatmap.sections).toEqual(['Algebra', 'Geometry']);
    const cells = (line: Line | undefined) =>
      line?.cells.map((cell) => [cell.section, cell.average, cell.students]);
    // A1: best results 90 80 70 60 60 → 72 (s5's failed attempt and the provisional result ignored).
    expect(cells(byName(heatmap.schools, 'a1'))).toEqual([
      ['Algebra', 72, 5],
      ['Geometry', 72, 5],
    ]);
    expect(byName(heatmap.schools, 'a1')?.whole).toEqual({ average: 72, students: 5 });
    // A2: Geometry scored 0 — a real 0. A4: no Geometry scores at all — null.
    expect(cells(byName(heatmap.schools, 'a2'))).toEqual([
      ['Algebra', 56.67, 6],
      ['Geometry', 0, 6],
    ]);
    expect(cells(byName(heatmap.schools, 'a4'))).toEqual([
      ['Algebra', 50, 5],
      ['Geometry', null, 0],
    ]);
    expect(byName(heatmap.schools, 'a6')).toBeUndefined();
    expect(heatmap.schools.some((line) => line.school.id === id('b1'))).toBe(false);
    expect(cells(heatmap.organization)).toEqual([
      ['Algebra', 59.38, 16],
      ['Geometry', 32.73, 11],
    ]);

    const chosen = data<Heatmap>(
      await get('orgAdminA', `/section-performance?examId=${id('e1')}&schoolIds=${id('a6')}`),
    );
    expect(chosen.schools).toHaveLength(1);
    expect(chosen.schools[0]?.whole).toEqual({ average: null, students: 0 });
    expect(chosen.schools[0]?.cells.every((cell) => cell.average === null)).toBe(true);
  });

  it('rejects a heatmap without an exam, of another organization or for another category', async () => {
    expect((await get('orgAdminA', '/section-performance')).statusCode).toBe(400);
    expect(await fieldOf('orgAdminA', `/section-performance?examId=${id('eB')}`)).toBe('examId');
    expect(
      await fieldOf(
        'orgAdminA',
        `/section-performance?examId=${id('e1')}&categoryId=${id('catK')}`,
      ),
    ).toBe('examId');
    expect(
      await fieldOf('orgAdminA', `/section-performance?examId=${id('e1')}&schoolIds=${id('b1')}`),
    ).toBe('schoolIds');
  });

  // --- comparison ----------------------------------------------------------------------------

  it('compares 2–10 schools of the organization and validates the selection', async () => {
    const compare = data<Comparison>(
      await get('orgAdminA', `/comparison?schoolIds=${id('a1')},${id('a3')},${id('a5')}`),
    );
    expect(compare.schools.map((s) => s.school.id)).toEqual([id('a1'), id('a3'), id('a5')]);
    expect(compare.sections).toBeNull();
    expect(compare.sectionsUnavailableReason).toBe('SELECT_ONE_EXAM');
    const [a1, a3, a5] = compare.schools;
    expect(a1?.ranks.AVERAGE_SCORE).toMatchObject({ rank: 1, status: 'RANKED', rankedSchools: 3 });
    expect(a1?.ranks.PASS_RATE).toMatchObject({ rank: 1, status: 'RANKED' });
    expect(a3?.ranks.AVERAGE_SCORE).toMatchObject({ rank: null, status: 'NOT_RANKED', value: 100 });
    expect(a5?.ranks.PARTICIPATION).toMatchObject({ rank: null, status: 'INSUFFICIENT_DATA' });

    const withExam = data<Comparison>(
      await get('orgAdminA', `/comparison?schoolIds=${id('a1')},${id('a2')}&examId=${id('e1')}`),
    );
    expect(withExam.sections).toEqual(['Algebra', 'Geometry']);
    expect(withExam.schools[1]?.sections?.cells.map((cell) => cell.average)).toEqual([56.67, 0]);
    // With one exam, A1's figures are E1 only: 90 80 70 60 60.
    expect(withExam.schools[0]?.figures.averageScore).toBe(72);

    expect(await fieldOf('orgAdminA', `/comparison?schoolIds=${id('a1')}`)).toBe('query.schoolIds');
    expect(await fieldOf('orgAdminA', `/comparison?schoolIds=${id('a1')},${id('a1')}`)).toBe(
      'query.schoolIds',
    );
    const eleven = Array.from({ length: 11 }, () => randomUUID()).join(',');
    expect(await fieldOf('orgAdminA', `/comparison?schoolIds=${eleven}`)).toBe('query.schoolIds');
    expect(await fieldOf('orgAdminA', `/comparison?schoolIds=${id('a1')},${id('b1')}`)).toBe(
      'schoolIds',
    );
    expect((await get('orgAdminA', '/comparison?schoolIds=a,b')).statusCode).toBe(400);
  });

  // --- detail --------------------------------------------------------------------------------

  it("details one school's figures, ranks, qualifiers per level and exams", async () => {
    const detail = data<Detail>(await get('orgAdminA', `/schools/${id('a1')}`));
    expect(detail.figures.averageScore).toBe(72.86);
    expect(detail.ranks.QUALIFIERS).toMatchObject({ rank: 1, value: 6 });
    expect(
      detail.qualifiersByLevel.map((level) => [
        level.level.sequence,
        level.nextLevel?.sequence ?? null,
        level.studentsWithResults,
        level.qualifiers,
        level.qualificationRate,
      ]),
    ).toEqual([
      [1, 2, 5, 5, 100],
      [2, 3, 1, 1, 100],
      [3, null, 1, 0, null],
    ]);
    expect(detail.exams.map((exam) => [exam.exam.id, exam.results]).sort()).toEqual(
      [
        [id('e1'), 5],
        [id('e2'), 1],
        [id('e3'), 1],
      ].sort(),
    );
    // Organization: active schools only, mean of every best result (A3 inactive excluded).
    // (510 + 340 + 250 + 300) / (7 + 6 + 5 + 3) = 66.67
    expect(detail.organization.averageScore).toBe(66.67);
    expect(detail.sections).toBeNull();
    expect(detail.sectionsUnavailableReason).toBe('SELECT_ONE_EXAM');

    const withExam = data<Detail>(
      await get('orgAdminA', `/schools/${id('a1')}?examId=${id('e1')}`),
    );
    expect(withExam.sections?.names).toEqual(['Algebra', 'Geometry']);
    expect(withExam.sections?.school.whole.average).toBe(72);

    const quiet = data<Detail>(await get('orgAdminA', `/schools/${id('a6')}`));
    expect(quiet.ranks.AVERAGE_SCORE).toMatchObject({ status: 'NO_DATA', value: null });
    const old = data<Detail>(await get('orgAdminA', `/schools/${id('a3')}`));
    expect(old.ranks.AVERAGE_SCORE.status).toBe('NOT_RANKED');
  });

  it('answers 404 for a school of another organization', async () => {
    expect((await get('orgAdminA', `/schools/${id('b1')}`)).statusCode).toBe(404);
    expect((await get('orgAdminB', `/schools/${id('a1')}`)).statusCode).toBe(404);
    expect((await get('orgAdminA', `/schools/${randomUUID()}`)).statusCode).toBe(404);
    expect((await get('orgAdminA', '/schools/not-a-uuid')).statusCode).toBe(400);
  });

  // --- exports -------------------------------------------------------------------------------

  it('exports the ranking to XLSX with the same figures as the API', async () => {
    const api = await ranking('PASS_RATE');
    const { created, file } = await exportAndDownload({
      reportType: 'RANKING',
      format: 'XLSX',
      filters: { metric: 'PASS_RATE' },
    });
    expect(created.fileName).toMatch(/^school-ranking-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(created.rowCount).toBe(api.items.length);
    const rows = await sheetRows(file.body);
    const headerIndex = rows.findIndex((row) => row[0] === 'Rank');
    const body = rows.slice(headerIndex + 1);
    expect(body.map((row) => [row[0], row[3], row[4]])).toEqual(
      api.items.map((item) => [
        item.rank === null ? '' : String(item.rank),
        item.school.name,
        item.value === null ? '' : String(item.value),
      ]),
    );
    // Downloads are the organization's own.
    expect((await download('orgAdminB', created.id)).status).toBe(404);
    expect(
      auditEvents.some((event) => event.action === 'school-performance.export.downloaded'),
    ).toBe(true);
  });

  it('exports a comparison and the heatmap to CSV, blank cells for no data', async () => {
    const api = data<Comparison>(
      await get('orgAdminA', `/comparison?schoolIds=${id('a1')},${id('a4')}&examId=${id('e1')}`),
    );
    const comparison = await exportAndDownload({
      reportType: 'COMPARISON',
      format: 'CSV',
      filters: { schoolIds: [id('a1'), id('a4')], examId: id('e1') },
    });
    const text = comparison.file.body.toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('Exam cycle');
    const rows = parseCsv(text.slice(1));
    const header = rows.findIndex((row) => row[0] === 'School code');
    const headerRow = rows[header] ?? [];
    const csvLines = rows.slice(header + 1);
    expect(csvLines).toHaveLength(2);
    const column = (name: string) => headerRow.indexOf(name);
    expect(csvLines.map((row) => row[column('Average student score (%)')])).toEqual(
      api.schools.map((s) => String(s.ranks.AVERAGE_SCORE.value)),
    );
    // A4 has no Geometry scores: an empty cell, not 0.
    expect(csvLines[1]?.[column('Section: Geometry (%)')]).toBe('');

    const heatmapApi = data<Heatmap>(
      await get('orgAdminA', `/section-performance?examId=${id('e1')}`),
    );
    const heatmap = await exportAndDownload({
      reportType: 'HEATMAP',
      format: 'CSV',
      filters: { examId: id('e1') },
    });
    const heatRows = parseCsv(heatmap.file.body.toString('utf8').slice(1));
    const start = heatRows.findIndex((row) => row[0] === 'School code');
    const data2 = heatRows.slice(start + 1);
    expect(data2[0]?.[1]).toBe('Organization (all schools)');
    expect(data2.slice(1).map((row) => [row[1], row[4], row[5]])).toEqual(
      heatmapApi.schools.map((line) => [
        line.school.name,
        line.cells[0]?.average === null ? '' : String(line.cells[0]?.average),
        line.cells[1]?.average === null ? '' : String(line.cells[1]?.average),
      ]),
    );
  });

  it('validates export filters and replays an export that is still pending', async () => {
    expect(
      (
        await post('orgAdminA', '/exports', {
          reportType: 'HEATMAP',
          format: 'CSV',
          filters: { examId: id('eB') },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post('orgAdminA', '/exports', {
          reportType: 'COMPARISON',
          format: 'CSV',
          filters: { schoolIds: [id('a1')] },
        })
      ).statusCode,
    ).toBe(400);
    const body = { reportType: 'RANKING', format: 'CSV', filters: { metric: 'QUALIFIERS' } };
    const first = data<ExportDto>(await post('orgAdminA', '/exports', body), 202);
    const again = data<ExportDto>(await post('orgAdminA', '/exports', body), 200);
    expect(again.id).toBe(first.id);
    expect((await get('orgAdminB', `/exports/${first.id}`)).statusCode).toBe(404);
    expect((await download('orgAdminA', first.id)).status).toBe(409);
    await drain();
  });

  // --- sharing -------------------------------------------------------------------------------

  it("lists the school's active School Admins as share recipients", async () => {
    const result = data<{ recipients: { id: string; name: string | null }[] }>(
      await get('orgAdminA', `/schools/${id('a1')}/share-recipients`),
    );
    expect(result.recipients.map((r) => r.id)).toEqual([
      principals.get('adminA1')?.userId,
      principals.get('adminA1b')?.userId,
    ]);
    expect((await get('orgAdminA', `/schools/${id('b1')}/share-recipients`)).statusCode).toBe(404);
  });

  it('shares a snapshot with the school admins by email (link only), idempotently and audited', async () => {
    const before = outbox().length;
    const requestId = randomUUID();
    const body = {
      schoolId: id('a1'),
      requestId,
      filters: { examId: id('e1') },
      message: 'Well done this term',
    };
    const created = data<{ share: Share; replayed: boolean }>(
      await post('orgAdminA', '/shares', body),
      201,
    );
    expect(created.replayed).toBe(false);
    const share = created.share;
    ids.share = share.id;
    expect(share.sharedBy).toEqual({ id: principals.get('orgAdminA')?.userId, name: 'Olga Admin' });
    expect(share.report.figures.averageScore).toBe(72);
    expect(share.recipients.map((r) => [r.id, r.deliveryStatus]).sort()).toEqual(
      [
        [principals.get('adminA1')?.userId, 'SENT'],
        [principals.get('adminA1b')?.userId, 'SENT'],
      ].sort(),
    );

    const sent = outbox().slice(before);
    expect(sent.flatMap((message) => message.to).sort()).toEqual(
      [
        emails[principals.get('adminA1')?.userId ?? ''],
        emails[principals.get('adminA1b')?.userId ?? ''],
      ].sort(),
    );
    for (const message of sent) {
      expect(message.text).toContain(`/app/school/shared-reports/${share.id}`);
      // A link only: no figures (percentages) in the email.
      expect(message.text.replace(/https?:\/\/\S+/g, '')).not.toContain('%');
    }

    const again = data<{ share: Share; replayed: boolean }>(
      await post('orgAdminA', '/shares', body),
      200,
    );
    expect(again.replayed).toBe(true);
    expect(again.share.id).toBe(share.id);
    expect(outbox().length).toBe(before + 2);

    // The same request id for another school is a conflict, not a second share.
    expect((await post('orgAdminA', '/shares', { ...body, schoolId: id('a2') })).statusCode).toBe(
      409,
    );

    const shared = auditEvents.filter(
      (event) => event.action === 'school-performance.report.shared' && event.outcome === 'success',
    );
    expect(shared).toHaveLength(1);
  });

  it('refuses to share with no admins, an inactive school or another organization', async () => {
    const share = (schoolId: string) =>
      post('orgAdminA', '/shares', { schoolId, requestId: randomUUID() });
    expect((await share(id('a6'))).statusCode).toBe(409);
    expect((await share(id('a3'))).statusCode).toBe(409);
    expect((await share(id('b1'))).statusCode).toBe(404);
    expect(
      (await post('orgAdminA', '/shares', { schoolId: id('a1'), requestId: randomUUID(), x: 1 }))
        .statusCode,
    ).toBe(400);
    expect((await get('orgAdminB', `/shares/${id('share')}`)).statusCode).toBe(404);
  });

  it("shows a shared report to its school's admins only and records the view", async () => {
    const list = data<{ items: { id: string; message: string | null }[] }>(
      await get('adminA1', '', SHARED),
    );
    expect(list.items.map((item) => item.id)).toEqual([id('share')]);
    expect(list.items[0]?.message).toBe('Well done this term');
    const report = data<{ report: Detail; sharedBy: string | null }>(
      await get('adminA1', `/${id('share')}`, SHARED),
    );
    expect(report.report.school.id).toBe(id('a1'));
    expect(report.sharedBy).toBe('Olga Admin');

    expect(data<{ items: unknown[] }>(await get('adminA2', '', SHARED)).items).toEqual([]);
    expect((await get('adminA2', `/${id('share')}`, SHARED)).statusCode).toBe(404);
    expect((await get('adminB1', `/${id('share')}`, SHARED)).statusCode).toBe(404);

    const tracked = data<Share>(await get('orgAdminA', `/shares/${id('share')}`));
    const viewer = tracked.recipients.find((r) => r.id === principals.get('adminA1')?.userId);
    expect(viewer?.viewedAt).not.toBeNull();
    const other = tracked.recipients.find((r) => r.id === principals.get('adminA1b')?.userId);
    expect(other?.viewedAt).toBeNull();
    expect(
      auditEvents.some((event) => event.action === 'school-performance.shared-report.viewed'),
    ).toBe(true);

    const page = data<{ items: { id: string }[] }>(
      await get('orgAdminA', `/shares?schoolId=${id('a1')}`),
    );
    expect(page.items.map((item) => item.id)).toEqual([id('share')]);
    expect(data<{ items: unknown[] }>(await get('orgAdminB', '/shares')).items).toEqual([]);
  });
});

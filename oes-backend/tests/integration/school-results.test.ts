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
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { schoolResultsModule } from '../../src/modules/school-results/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * School Results and Reports against a real PostgreSQL database. Set TEST_DATABASE_URL to enable.
 *
 * Organization A: School A1 (the caller) and A2 (a peer, five results on exam E1). Organization B
 * holds one result. Nothing outside School A1 may appear in A1's rows; the section comparison
 * may use A2's results only as aggregates.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/school-admin/results';
const TZ = 'Asia/Kolkata';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GET_PATHS = [
  '/options',
  '',
  '/qualified-students',
  '/section-performance?examId=00000000-0000-4000-8000-000000000000',
  '/exports',
];

interface Envelope<T> {
  data: T;
}
interface Row {
  studentId: string;
  studentName: string;
  grade: number;
  exam: { id: string; code: string };
  examLevel: { name: string };
  examDate: string | null;
  score: { marksObtained: number; totalMarks: number; percentage: number } | null;
  resultStatus: string;
  qualificationStatus: string;
  nextEligibleLevel: { id: string; name: string } | null;
}
interface Page {
  items: Row[];
  page: { page: number; pageSize: number; totalItems: number; totalPages: number };
}
interface Line {
  schoolAverage: number | null;
  overallAverage: number | null;
  difference: number | null;
  schoolStudents: number;
  overallStudents: number;
  comparison: string;
}
interface Sections {
  totals: Line;
  sections: (Line & { sectionName: string })[];
  exam: { id: string; level: { name: string } };
}
interface ExportDto {
  id: string;
  status: string;
  rowCount: number | null;
  fileName: string | null;
  downloadAvailable: boolean;
  error: { code: string } | null;
}

describe.skipIf(!url)('School results and reports API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let job: BackgroundJob;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';

  async function createSchool(organizationId: string, name: string) {
    const row = await database.db
      .insertInto('schools')
      .values({
        organization_id: organizationId,
        name: `${name} ${run}`,
        code: `C${run}${name.slice(-2)}`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createLevel(organizationId: string, sequenceNo: number, isActive = true) {
    const row = await database.db
      .insertInto('exam_levels')
      .values({
        organization_id: organizationId,
        code: `L${sequenceNo}-${run}`,
        name: `Level ${sequenceNo}`,
        sequence: sequenceNo,
        is_active: isActive,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createCategory(organizationId: string) {
    const row = await database.db
      .insertInto('student_categories')
      .values({
        organization_id: organizationId,
        code: `C-${run}`,
        name: 'Category',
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

  async function createUser(
    role: Role,
    organizationId: string,
    options: { schoolId?: string | null; grade?: number; name?: string } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const schoolId = options.schoolId ?? null;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.SCHOOL_ADMIN || role === ROLES.STUDENT ? schoolId : null,
        email: `school.results.${run}.${n}@example.com`,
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
          school_id: schoolId,
          school_name_other: null,
          full_name: options.name ?? `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: options.grade ?? 9,
          gender: 'PREFER_NOT_TO_SAY',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: null,
          category_status: 'PENDING_REVIEW',
          category_review_reason: 'NO_MATCHING_CATEGORY',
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
    startsAt: Date,
  ) {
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

  const registrations = new Map<string, string>();
  const attemptNumbers = new Map<string, number>();

  /**
   * A result for an attempt (registration and attempt created as needed), with section scores
   * out of 50 marks each.
   */
  async function result(
    organizationId: string,
    schoolId: string,
    examId: string,
    studentId: string,
    percentage: number,
    options: {
      status?: 'PUBLISHED' | 'PROVISIONAL';
      outcome?: 'PASS' | 'FAIL' | 'DISQUALIFIED';
      sections?: Record<string, number>;
      publishedAt?: Date;
    } = {},
  ) {
    const key = `${examId}:${studentId}`;
    let registrationId = registrations.get(key);
    if (!registrationId) {
      const { rows } = await sql<{ id: string }>`
        insert into exam_registrations
          (organization_id, school_id, exam_id, student_id, status, confirmed_at)
        values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, 'CONFIRMED', now())
        returning id
      `.execute(database.db);
      registrationId = rows[0]?.id ?? '';
      registrations.set(key, registrationId);
    }
    const number = (attemptNumbers.get(key) ?? 0) + 1;
    attemptNumbers.set(key, number);
    const attempt = await sql<{ id: string }>`
      insert into exam_attempts
        (organization_id, school_id, exam_id, student_id, registration_id, attempt_number, status,
         expires_at, submitted_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${registrationId},
        ${number}, 'SUBMITTED', now() + interval '1 hour', now())
      returning id
    `.execute(database.db);
    const status = options.status ?? 'PUBLISHED';
    const outcome = options.outcome ?? (percentage >= 50 ? 'PASS' : 'FAIL');
    const inserted = await sql<{ id: string }>`
      insert into results
        (organization_id, school_id, exam_id, student_id, attempt_id, total_marks, marks_obtained,
         percentage, outcome, status, published_at)
      values (${organizationId}, ${schoolId}, ${examId}, ${studentId}, ${attempt.rows[0]?.id ?? ''},
        100, ${percentage}, ${percentage}, ${outcome}, ${status},
        ${status === 'PUBLISHED' ? (options.publishedAt ?? new Date()) : null})
      returning id
    `.execute(database.db);
    const resultId = inserted.rows[0]?.id ?? '';
    for (const [section, marks] of Object.entries(options.sections ?? {})) {
      await sql`
        insert into result_section_scores (result_id, section, total_marks, marks_obtained)
        values (${resultId}, ${section}, 50, ${marks})
      `.execute(database.db);
    }
    return resultId;
  }

  const headers = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const get = (who: string | null, path: string) =>
    app.inject({ method: 'GET', url: `${BASE}${path}`, headers: headers(who) });
  const post = (who: string | null, path: string, payload: unknown) =>
    app.inject({ method: 'POST', url: `${BASE}${path}`, headers: headers(who), payload });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Envelope<T>>().data;
  };
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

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

  async function drain() {
    let guard = 0;
    while ((await job.runOnce()) && guard < 50) guard += 1;
  }

  async function sheetRows(body: Buffer): Promise<string[][]> {
    const workbook = new ExcelJS.Workbook();
    // exceljs types `load` with an older Buffer type than @types/node now uses.
    await workbook.xlsx.load(body as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.getWorksheet('Report');
    const rows: string[][] = [];
    sheet?.eachRow((row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(
        values.map((value) =>
          typeof value === 'string' || typeof value === 'number' ? String(value) : '',
        ),
      );
    });
    return rows;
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

    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const category = await createCategory(orgA);
    const categoryB = await createCategory(orgB);
    ids.l1 = await createLevel(orgA, 1);
    ids.l2 = await createLevel(orgA, 2);
    // Level 3 is inactive: nobody progresses to it.
    ids.l3 = await createLevel(orgA, 3, false);
    const levelB = await createLevel(orgB, 1);
    await createLevel(orgB, 2);

    const a1 = await createSchool(orgA, 'School A1');
    const a2 = await createSchool(orgA, 'School A2');
    const b1 = await createSchool(orgB, 'School B1');
    Object.assign(ids, { a1, a2, b1 });

    principals.set('adminA1', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a1 }));
    principals.set('adminA2', await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a2 }));
    principals.set('portalAdmin', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set('student', await createUser(ROLES.STUDENT, orgA, { schoolId: a1 }));
    const unassigned = await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: a1 });
    principals.set('noSchool', { ...unassigned, tenant: { organizationId: orgA, schoolId: null } });

    const now = Date.now();
    ids.e1 = await createExam(orgA, category, id('l1'), 'E1', new Date(now - 10 * DAY));
    ids.e2 = await createExam(orgA, category, id('l2'), 'E2', new Date(now - 5 * DAY));
    ids.e3 = await createExam(
      orgA,
      category,
      id('l1'),
      'E3',
      new Date('2025-06-15T10:00:00+05:30'),
    );
    ids.eB = await createExam(orgB, categoryB, levelB, 'EB', new Date(now - 10 * DAY));

    const student = async (name: string, grade: number, schoolId = a1) =>
      (await createUser(ROLES.STUDENT, orgA, { schoolId, grade, name })).userId;
    ids.s1 = await student('Asha', 9);
    ids.s2 = await student('Bina', 10);
    ids.s3 = await student('Chetan', 9);
    ids.s4 = await student('Dev', 9);
    ids.s5 = await student('Esha', 10);

    // E1 at A1: Asha 80 (Math 40, Science 40); Bina failed 40 then passed 70 (Math 30,
    // Science 40); Chetan only has a provisional 55.
    await result(orgA, a1, id('e1'), id('s1'), 80, { sections: { Math: 40, Science: 40 } });
    await result(orgA, a1, id('e1'), id('s2'), 40, {
      sections: { Math: 10, Science: 10 },
      publishedAt: new Date(now - 2 * DAY),
    });
    await result(orgA, a1, id('e1'), id('s2'), 70, { sections: { Math: 30, Science: 40 } });
    await result(orgA, a1, id('e1'), id('s3'), 55, { status: 'PROVISIONAL' });
    // E2 (level 2, the top active level) at A1: Dev 90.
    await result(orgA, a1, id('e2'), id('s4'), 90, { sections: { Math: 45 } });
    // E3 (June 2025) at A1: Esha disqualified.
    await result(orgA, a1, id('e3'), id('s5'), 0, { outcome: 'DISQUALIFIED' });

    // A2: five E1 results 50…90 (sections equal to the percentage), one E2 result.
    ids.a2Students = '';
    for (const score of [50, 60, 70, 80, 90]) {
      const peer = await student(`Peer ${String(score)}`, 9, a2);
      ids.a2Students += `${peer},`;
      await result(orgA, a2, id('e1'), peer, score, {
        sections: { Math: score / 2, Science: score / 2 },
      });
    }
    const peerE2 = await student('Peer E2', 9, a2);
    ids.a2Students += peerE2;
    await result(orgA, a2, id('e2'), peerE2, 60, { sections: { Math: 30 } });

    // Organization B.
    ids.bStudent = (
      await createUser(ROLES.STUDENT, orgB, { schoolId: b1, grade: 9, name: 'Other Org' })
    ).userId;
    await result(orgB, b1, id('eB'), id('bStudent'), 100);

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
    const jobs = schoolResultsModule.jobs?.(app.deps) ?? [];
    const first = jobs[0];
    if (!first) throw new Error('school-results registers no job');
    job = first;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access and isolation -------------------------------------------------------------------

  it('answers 401 without a session and 403 to every role but School Admin', async () => {
    for (const path of GET_PATHS) {
      expect((await get(null, path)).statusCode, path).toBe(401);
      for (const who of ['portalAdmin', 'orgAdmin', 'student']) {
        expect((await get(who, path)).statusCode, `${who} ${path}`).toBe(403);
      }
    }
    const body = { reportType: 'RESULTS', format: 'XLSX' };
    expect((await post(null, '/exports', body)).statusCode).toBe(401);
    expect((await post('student', '/exports', body)).statusCode).toBe(403);
    expect((await post('portalAdmin', '/exports', body)).statusCode).toBe(403);
  });

  it('refuses a School Admin whose session has no school', async () => {
    for (const path of GET_PATHS) {
      const response = await get('noSchool', path);
      expect(response.statusCode, path).toBe(403);
      expect(errorCode(response)).toBe('FORBIDDEN');
    }
    expect(
      (await post('noSchool', '/exports', { reportType: 'RESULTS', format: 'PDF' })).statusCode,
    ).toBe(403);
  });

  it('never accepts a school id from the request', async () => {
    for (const path of GET_PATHS) {
      const separator = path.includes('?') ? '&' : '?';
      const response = await get('adminA1', `${path}${separator}schoolId=${id('a2')}`);
      expect(response.statusCode, path).toBe(400);
      expect(errorCode(response)).toBe('VALIDATION_FAILED');
    }
    for (const body of [
      { reportType: 'RESULTS', format: 'XLSX', schoolId: id('a2') },
      { reportType: 'RESULTS', format: 'XLSX', filters: { schoolId: id('a2') } },
    ]) {
      expect((await post('adminA1', '/exports', body)).statusCode).toBe(400);
    }
  });

  it('rejects invalid filters', async () => {
    for (const query of [
      '?grade=13',
      '?from=2026-01-01',
      '?from=2026-02-01&to=2026-01-01',
      '?sort=password',
      '?resultStatus=WITHHELD',
      '?pageSize=101',
      '?examId=not-a-uuid',
    ]) {
      const response = await get('adminA1', query);
      expect(response.statusCode, query).toBe(400);
    }
    expect((await get('adminA1', '/section-performance')).statusCode).toBe(400);
    expect(
      (await post('adminA1', '/exports', { reportType: 'SECTION_PERFORMANCE', format: 'PDF' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await post('adminA1', '/exports', { reportType: 'RESULTS', format: 'CSV' })).statusCode,
    ).toBe(400);
  });

  // --- results --------------------------------------------------------------------------------

  it('lists one result of record per student and exam, newest exam first', async () => {
    const page = data<Page>(await get('adminA1', ''));
    expect(page.page).toEqual({ page: 1, pageSize: 20, totalItems: 5, totalPages: 1 });
    expect(page.items.map((row) => row.studentName)).toEqual([
      'Dev',
      'Asha',
      'Bina',
      'Chetan',
      'Esha',
    ]);
    const [dev, asha, bina, chetan, esha] = page.items;
    expect(dev).toMatchObject({
      resultStatus: 'PASS',
      qualificationStatus: 'QUALIFIED',
      // Level 3 is inactive: no next level.
      nextEligibleLevel: null,
      score: { marksObtained: 90, totalMarks: 100, percentage: 90 },
    });
    expect(asha?.nextEligibleLevel?.id).toBe(id('l2'));
    // The latest published result counts (70 after an earlier 40).
    expect(bina).toMatchObject({
      grade: 10,
      resultStatus: 'PASS',
      qualificationStatus: 'QUALIFIED',
      score: { percentage: 70 },
      examLevel: { name: 'Level 1' },
    });
    // A provisional result is PENDING and its marks are hidden.
    expect(chetan).toMatchObject({
      resultStatus: 'PENDING',
      qualificationStatus: 'PENDING',
      score: null,
      nextEligibleLevel: null,
    });
    expect(esha).toMatchObject({
      resultStatus: 'DISQUALIFIED',
      qualificationStatus: 'NOT_QUALIFIED',
      examDate: '2025-06-15',
    });
  });

  it('filters, sorts and pages in the database', async () => {
    const names = async (query: string) =>
      data<Page>(await get('adminA1', query)).items.map((row) => row.studentName);
    expect(await names('?resultStatus=PENDING')).toEqual(['Chetan']);
    expect(await names('?qualificationStatus=QUALIFIED')).toEqual(['Dev', 'Asha', 'Bina']);
    expect(await names(`?examId=${id('e1')}&grade=10`)).toEqual(['Bina']);
    expect(await names(`?examLevelId=${id('l2')}`)).toEqual(['Dev']);
    expect(await names('?from=2025-06-01&to=2025-06-30')).toEqual(['Esha']);
    expect(await names('?sort=-score,studentName')).toEqual([
      'Dev',
      'Asha',
      'Bina',
      'Esha',
      'Chetan',
    ]);
    const second = data<Page>(await get('adminA1', '?pageSize=2&page=2'));
    expect(second.page).toEqual({ page: 2, pageSize: 2, totalItems: 5, totalPages: 3 });
    expect(second.items).toHaveLength(2);
  });

  it('shows only the caller school, and another organization’s ids find nothing', async () => {
    const bodies = [
      (await get('adminA1', '')).body,
      (await get('adminA1', '/qualified-students')).body,
      (await get('adminA1', '/options')).body,
      (await get('adminA1', `/section-performance?examId=${id('e1')}`)).body,
    ];
    for (const body of bodies) {
      for (const foreign of [id('a2'), id('b1'), id('bStudent'), ...id('a2Students').split(',')]) {
        expect(body).not.toContain(foreign);
      }
    }
    expect(data<Page>(await get('adminA1', `?examId=${id('eB')}`)).items).toEqual([]);
    expect((await get('adminA1', `/section-performance?examId=${id('eB')}`)).statusCode).toBe(404);
    // A2 sees its own six results only.
    expect(data<Page>(await get('adminA2', '')).page.totalItems).toBe(6);
  });

  it('lists students qualified for a higher active level', async () => {
    const page = data<Page>(await get('adminA1', '/qualified-students'));
    expect(page.items.map((row) => [row.studentName, row.nextEligibleLevel?.name])).toEqual([
      ['Asha', 'Level 2'],
      ['Bina', 'Level 2'],
    ]);
    const pending = data<Page>(
      await get('adminA1', '/qualified-students?qualificationStatus=PENDING'),
    );
    expect(pending.items.map((row) => row.studentName)).toEqual(['Chetan']);
    const options = data<{ exams: { id: string }[]; grades: number[]; school: { id: string } }>(
      await get('adminA1', '/options'),
    );
    expect(options.school.id).toBe(id('a1'));
    expect(options.exams.map((exam) => exam.id)).toEqual([id('e2'), id('e1'), id('e3')]);
    expect(options.grades).toEqual([9, 10]);
  });

  // --- section performance --------------------------------------------------------------------

  it('compares section averages with the organization (aggregates only)', async () => {
    const report = data<Sections>(await get('adminA1', `/section-performance?examId=${id('e1')}`));
    expect(report.exam.level.name).toBe('Level 1');
    // School: Asha 80 and Bina 70 (latest published); organization: those plus 50…90.
    expect(report.totals).toEqual({
      schoolAverage: 75,
      overallAverage: 71.4,
      difference: 3.6,
      schoolStudents: 2,
      overallStudents: 7,
      comparison: 'AVAILABLE',
    });
    expect(report.sections).toEqual([
      {
        sectionName: 'Math',
        schoolAverage: 70,
        overallAverage: 70,
        difference: 0,
        schoolStudents: 2,
        overallStudents: 7,
        comparison: 'AVAILABLE',
      },
      {
        sectionName: 'Science',
        schoolAverage: 80,
        overallAverage: 72.9,
        difference: 7.1,
        schoolStudents: 2,
        overallStudents: 7,
        comparison: 'AVAILABLE',
      },
    ]);

    const grade9 = data<Sections>(
      await get('adminA1', `/section-performance?examId=${id('e1')}&grade=9`),
    );
    expect(grade9.totals).toMatchObject({
      schoolAverage: 80,
      overallAverage: 71.7,
      schoolStudents: 1,
      overallStudents: 6,
    });

    // E2: one result from another school is not enough to compare against.
    const e2 = data<Sections>(await get('adminA1', `/section-performance?examId=${id('e2')}`));
    expect(e2.totals).toEqual({
      schoolAverage: 90,
      overallAverage: null,
      difference: null,
      schoolStudents: 1,
      overallStudents: 0,
      comparison: 'TOO_FEW_RESULTS',
    });
  });

  // --- exports --------------------------------------------------------------------------------

  it('generates an XLSX results export in the background and serves it to the school only', async () => {
    const created = await post('adminA1', '/exports', {
      reportType: 'RESULTS',
      format: 'XLSX',
      filters: { examId: id('e1') },
    });
    expect(created.statusCode, created.body).toBe(202);
    const queued = created.json<Envelope<ExportDto>>().data;
    expect(queued).toMatchObject({ status: 'PENDING', downloadAvailable: false });

    // A double click returns the same export.
    const again = await post('adminA1', '/exports', {
      reportType: 'RESULTS',
      format: 'XLSX',
      filters: { examId: id('e1') },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json<Envelope<ExportDto>>().data.id).toBe(queued.id);

    expect((await download('adminA1', queued.id)).status).toBe(409);
    await drain();

    const done = data<ExportDto>(await get('adminA1', `/exports/${queued.id}`));
    expect(done).toMatchObject({ status: 'COMPLETED', rowCount: 3, downloadAvailable: true });
    expect(done.fileName).toMatch(/^examination-results-\d{4}-\d{2}-\d{2}\.xlsx$/);

    const file = await download('adminA1', queued.id);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(file.headers['cache-control']).toBe('no-store');
    const rows = await sheetRows(file.body);
    expect(rows[0]?.[0]).toBe('Examination results');
    expect(rows.some((row) => row[0] === 'School' && row[1]?.includes('School A1'))).toBe(true);
    expect(rows.some((row) => row[0] === 'Exam' && row[1]?.includes('Exam E1'))).toBe(true);
    const headerIndex = rows.findIndex((row) => row[0] === 'Student name');
    const body = rows.slice(headerIndex + 1);
    expect(body.map((row) => row[0])).toEqual(['Asha', 'Bina', 'Chetan']);
    expect(body[1]?.slice(6, 10)).toEqual(['70 / 100', '70', 'Pass', 'Qualified']);
    expect(body[2]?.slice(8, 10)).toEqual(['Pending', 'Pending']);

    // Another school's admin cannot see or download it.
    expect((await get('adminA2', `/exports/${queued.id}`)).statusCode).toBe(404);
    expect((await download('adminA2', queued.id)).status).toBe(404);
    expect(
      data<ExportDto[]>(await get('adminA2', '/exports')).map((item) => item.id),
    ).not.toContain(queued.id);
    expect(data<ExportDto[]>(await get('adminA1', '/exports')).map((item) => item.id)).toContain(
      queued.id,
    );

    const actions = auditEvents.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'school-results.export.requested',
        'school-results.export.completed',
        'school-results.export.downloaded',
      ]),
    );
  });

  it('generates PDF and section-performance exports', async () => {
    const pdf = (
      await post('adminA1', '/exports', { reportType: 'QUALIFIED_STUDENTS', format: 'PDF' })
    ).json<Envelope<ExportDto>>().data;
    const sections = (
      await post('adminA1', '/exports', {
        reportType: 'SECTION_PERFORMANCE',
        format: 'XLSX',
        filters: { examId: id('e1') },
      })
    ).json<Envelope<ExportDto>>().data;
    await drain();

    const pdfFile = await download('adminA1', pdf.id);
    expect(pdfFile.status).toBe(200);
    expect(pdfFile.headers['content-type']).toContain('application/pdf');
    expect(pdfFile.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(data<ExportDto>(await get('adminA1', `/exports/${pdf.id}`)).rowCount).toBe(2);

    const rows = await sheetRows((await download('adminA1', sections.id)).body);
    const headerIndex = rows.findIndex((row) => row[0] === 'Section');
    expect(rows.slice(headerIndex + 1).map((row) => row.slice(0, 4))).toEqual([
      ['All sections (whole exam)', '75', '71.4', '3.6'],
      ['Math', '70', '70', '0'],
      ['Science', '80', '72.9', '7.1'],
    ]);

    // An exam of another organization is refused before anything is queued.
    expect(
      (
        await post('adminA1', '/exports', {
          reportType: 'SECTION_PERFORMANCE',
          format: 'PDF',
          filters: { examId: id('eB') },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('expires downloads after the retention period and deletes the file', async () => {
    const created = (
      await post('adminA1', '/exports', {
        reportType: 'RESULTS',
        format: 'PDF',
        filters: { grade: 10 },
      })
    ).json<Envelope<ExportDto>>().data;
    await drain();
    const stored = await database.db
      .selectFrom('school_report_exports')
      .select(['storage_key'])
      .where('id', '=', created.id)
      .executeTakeFirstOrThrow();
    const key = stored.storage_key ?? '';
    expect(await app.deps.integrations.storage.getObject(key)).not.toBeNull();

    await database.db
      .updateTable('school_report_exports')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', created.id)
      .execute();
    expect(data<ExportDto>(await get('adminA1', `/exports/${created.id}`)).status).toBe('EXPIRED');
    expect((await download('adminA1', created.id)).status).toBe(409);

    await drain();
    expect(await app.deps.integrations.storage.getObject(key)).toBeNull();
    const row = await database.db
      .selectFrom('school_report_exports')
      .select(['status', 'storage_key'])
      .where('id', '=', created.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'EXPIRED', storage_key: null });
  });

  it('retries a lost job and fails it after the maximum attempts', async () => {
    const created = (
      await post('adminA1', '/exports', {
        reportType: 'RESULTS',
        format: 'XLSX',
        filters: { grade: 9 },
      })
    ).json<Envelope<ExportDto>>().data;
    // Simulate a worker that crashed three times while holding the job.
    await database.db
      .updateTable('school_report_exports')
      .set({ status: 'PROCESSING', attempts: 3, locked_at: new Date(Date.now() - 3_600_000) })
      .where('id', '=', created.id)
      .execute();
    await drain();
    const failed = data<ExportDto>(await get('adminA1', `/exports/${created.id}`));
    expect(failed).toMatchObject({ status: 'FAILED', error: { code: 'GENERATION_FAILED' } });
    expect((await download('adminA1', created.id)).status).toBe(409);
  });
});

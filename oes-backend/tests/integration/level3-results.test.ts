import { randomUUID } from 'node:crypto';

import ExcelJS from 'exceljs';
import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { signAdmitCardToken } from '../../src/modules/level3/level3.rules.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
} from '../helpers/test-app.js';

/**
 * Level 3 attendance, offline results, ranking, publication and certificates
 * (docs/level3-results-api.md) against PostgreSQL: QR scan rules and duplicates, manual marks and
 * the correction permission, finalization locks, score validation, the Excel import (validate,
 * review, confirm, partial), ranking with ties, publication idempotency, certificates, student
 * and public privacy, and school isolation. Set TEST_DATABASE_URL to enable. Students carry no
 * tenant.
 */
const url = process.env.TEST_DATABASE_URL;
const ADMIN = '/api/v1/admin/exams/level-3';
const STUDENT = '/api/v1/student/exams/level-3';
const PUBLIC = '/api/v1/public/exams/level-3';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('Level 3 attendance and results (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sequence = 0;
  let timeZone = 'Asia/Kolkata';
  let categoryA: string;
  let categoryB: string;
  let level3: string;
  const schools: { a: string; b: string } = { a: '', b: '' };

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
  const day = (offsetDays: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(
      new Date(Date.now() + offsetDays * 86_400_000),
    );

  // --- fixtures ---------------------------------------------------------------------------------

  async function createUser(
    role: Role,
    options: { organizationId?: string; schoolId?: string | null; category?: string } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const organizationId = options.organizationId ?? orgA;
    const schoolId = options.schoolId ?? null;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `l3r.${run}.${n}@example.com`,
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
          school_id: schoolId,
          school_name_other: schoolId ? null : 'Other School',
          full_name: `Result Student ${n}`,
          date_of_birth: '2012-05-01',
          age_at_registration: 14,
          grade: 8,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Test address Pune',
          category_id: options.category ?? categoryA,
          category_status: 'ASSIGNED',
        })
        .execute();
    }
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  async function createExam(): Promise<string> {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: categoryA,
        exam_level_id: level3,
        code: `L3R-${run}-${String(sequence)}`,
        title: `Level 3 results exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() - 3 * 86_400_000),
        ends_at: new Date(Date.now() + 86_400_000),
        duration_minutes: 120,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: false,
        template_version_id: null,
        pass_marks: 40,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createVenue(examId: string): Promise<string> {
    const row = await sql<{ id: string }>`
      insert into level3_venues (organization_id, exam_id, name, address, city, state, pincode,
        capacity) values (${orgA}, ${examId}, 'ABC Public School', 'Main Road', 'Pune',
        'Maharashtra', '411001', 200) returning id`.execute(database.db);
    return row.rows[0]?.id ?? '';
  }

  async function createSlot(
    venueId: string,
    date: string,
    reporting = '00:00',
    start = '00:30',
    end = '23:59',
  ): Promise<string> {
    const row = await sql<{ id: string }>`
      insert into level3_slots (venue_id, exam_date, reporting_time, start_time, end_time, capacity)
      values (${venueId}, ${date}, ${reporting}, ${start}, ${end}, 100) returning id`.execute(
      database.db,
    );
    return row.rows[0]?.id ?? '';
  }

  interface Person {
    name: string;
    id: string;
    allocationId: string;
    cardId: string;
    roll: string;
    token: string;
  }

  /** A student allocated to a slot with a published admit card (the output of the Level 3 ticket). */
  async function allocate(
    examId: string,
    venueId: string,
    slotId: string,
    options: { school?: string; category?: string; name?: string } = {},
  ): Promise<Person> {
    const principal = await createUser(ROLES.STUDENT, {
      schoolId: options.school ?? schools.a,
      category: options.category ?? categoryA,
    });
    const name = options.name ?? `st-${randomUUID().slice(0, 8)}`;
    principals.set(name, principal);
    const count = await sql<{ n: string }>`
      select count(*) as n from level3_allocations where exam_id = ${examId}`.execute(database.db);
    const roll = `L3-${String(Number(count.rows[0]?.n ?? 0) + 1).padStart(5, '0')}`;
    const allocation = await sql<{ id: string }>`
      insert into level3_allocations (organization_id, exam_id, student_id, school_id, venue_id,
        slot_id, roll_number) values (${orgA}, ${examId}, ${principal.userId},
        ${options.school ?? schools.a}, ${venueId}, ${slotId}, ${roll}) returning id`.execute(
      database.db,
    );
    const allocationId = allocation.rows[0]?.id ?? '';
    const card = await sql<{ id: string }>`
      insert into level3_admit_cards (organization_id, exam_id, allocation_id, admit_card_number,
        document_version, status, published_at)
      values (${orgA}, ${examId}, ${allocationId}, ${`ADM-${run}-${randomUUID().slice(0, 8)}`}, 1,
        'PUBLISHED', now()) returning id`.execute(database.db);
    const cardId = card.rows[0]?.id ?? '';
    return {
      name,
      id: principal.userId,
      allocationId,
      cardId,
      roll,
      token: signAdmitCardToken(app.deps.config.admitCards.signingSecret, {
        admitCardId: cardId,
        version: 1,
      }),
    };
  }

  const mark = (
    who: string,
    examId: string,
    allocationId: string,
    status: string,
    reason = 'Checked at the gate',
  ) => call(who, 'POST', `${ADMIN}/attendance/manual`, { examId, allocationId, status, reason });
  const finalizeAttendance = (examId: string, extra: Record<string, unknown> = {}) =>
    call('portal', 'POST', `${ADMIN}/attendance/finalize`, { examId, ...extra });
  const saveResult = (examId: string, studentId: string, score: number, who = 'portal') =>
    call(who, 'POST', `${ADMIN}/results`, { examId, studentId, score });

  interface Flow {
    exam: string;
    venue: string;
    slot: string;
    people: Person[];
  }

  /** A finished (yesterday) slot with `count` allocated students, all still PENDING. */
  async function flow(count: number, options: { school?: string[]; category?: string[] } = {}) {
    const exam = await createExam();
    const venue = await createVenue(exam);
    const slot = await createSlot(venue, day(-1), '08:30', '09:00', '11:00');
    const people: Person[] = [];
    for (let index = 0; index < count; index += 1) {
      people.push(
        await allocate(exam, venue, slot, {
          school: options.school?.[index] ?? schools.a,
          category: options.category?.[index] ?? categoryA,
        }),
      );
    }
    return { exam, venue, slot, people } satisfies Flow;
  }

  /** Builds an .xlsx in memory with the template's header. */
  async function workbook(
    rows: (string | number | { formula: string } | null)[][],
    options: { examId?: string; header?: string[] } = {},
  ): Promise<Buffer> {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Results');
    sheet.addRow(options.header ?? ['Roll Number', 'Application Number', 'Score', 'Remarks']);
    for (const row of rows) sheet.addRow(row);
    if (options.examId) {
      const meta = book.addWorksheet('Exam', { state: 'hidden' });
      meta.addRow(['Exam ID', 'Exam name', 'Maximum marks']);
      meta.addRow([options.examId, 'x', 100]);
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  const upload = async (
    who: string | null,
    fields: { examId: string; file?: Buffer; fileName?: string },
  ) => {
    const form = new FormData();
    form.append('examId', fields.examId);
    if (fields.file)
      form.append('file', new File([fields.file], fields.fileName ?? 'results.xlsx'));
    const request = new Request('http://localhost/', { method: 'POST', body: form });
    return app.inject({
      method: 'POST',
      url: `${ADMIN}/results/import`,
      headers: {
        origin: ALLOWED_ORIGIN,
        'content-type': request.headers.get('content-type') ?? '',
        ...(who ? { 'x-test-user': who } : {}),
      },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  };

  const appNumber = (userId: string) =>
    `APP-${userId.replaceAll('-', '').slice(0, 8).toUpperCase()}`;

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(
      (await import('../helpers/test-app.js')).testConfig(env),
      pino({ level: 'silent' }),
    );
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    const newCategory = async (code: string) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: orgA,
            code: `${code}-${run}`,
            name: `Category ${code} ${run}`,
            min_age: 9,
            max_age: 16,
            min_grade: 4,
            max_grade: 10,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    categoryA = await newCategory('A');
    categoryB = await newCategory('B');
    level3 = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: orgA, code: 'Level 3', name: 'Level 3', sequence: 3 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const newSchool = async (name: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({
            organization_id: orgA,
            name: `${name} ${run}`,
            code: `R${name}${run}`.toUpperCase().slice(0, 20),
            city: 'Pune',
            state: 'Maharashtra',
            address: 'School road',
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    schools.a = await newSchool('Alpha');
    schools.b = await newSchool('Beta');
    const portal = await createUser(ROLES.PORTAL_ADMIN);
    principals.set('portal', portal);
    // An administrator who has the exam permissions but not the correction permission.
    principals.set('noCorrect', {
      ...portal,
      userId: (await createUser(ROLES.PORTAL_ADMIN)).userId,
      permissions: portal.permissions.filter((permission) => permission !== 'level3:correct'),
    });
    principals.set('schoolAdminA', await createUser(ROLES.SCHOOL_ADMIN, { schoolId: schools.a }));
    principals.set('schoolAdminB', await createUser(ROLES.SCHOOL_ADMIN, { schoolId: schools.b }));
    principals.set('portalOther', await createUser(ROLES.PORTAL_ADMIN, { organizationId: orgB }));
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
    timeZone = app.deps.config.publicSite.timeZone;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // ==============================================================================================
  // QR scan
  // ==============================================================================================

  it('marks a student present from the QR code and never creates a second record on a rescan', async () => {
    const exam = await createExam();
    const venue = await createVenue(exam);
    const slot = await createSlot(venue, day(0));
    const person = await allocate(exam, venue, slot);

    const first = data<Record<string, unknown>>(
      await call('portal', 'POST', `${ADMIN}/attendance/scan`, {
        examId: exam,
        slotId: slot,
        qrToken: person.token,
      }),
    );
    expect(first).toMatchObject({
      studentId: person.id,
      rollNumber: person.roll,
      attendanceStatus: 'PRESENT',
      method: 'QR_SCAN',
    });
    expect(typeof first.checkInTime).toBe('string');

    const again = await call('portal', 'POST', `${ADMIN}/attendance/scan`, {
      examId: exam,
      slotId: slot,
      qrToken: person.token,
    });
    expect(again.statusCode).toBe(409);
    expect(errorOf(again).code).toBe('ATTENDANCE_ALREADY_MARKED');
    expect(errorOf(again).details?.map((detail) => detail.field)).toContain('checkInTime');

    const rows = await sql<{ n: string; h: string }>`
      select (select count(*) from level3_attendance where exam_id = ${exam}) as n,
             (select count(*) from level3_attendance_history h
              join level3_attendance a on a.id = h.attendance_id where a.exam_id = ${exam}) as h`.execute(
      database.db,
    );
    expect(Number(rows.rows[0]?.n)).toBe(1);
    expect(Number(rows.rows[0]?.h)).toBe(1);
  });

  it('refuses cards of another slot, exam, a forged token, a superseded card and a closed window', async () => {
    const exam = await createExam();
    const venue = await createVenue(exam);
    const slot = await createSlot(venue, day(0));
    const otherSlot = await createSlot(venue, day(0), '00:00', '00:10', '23:00');
    const person = await allocate(exam, venue, slot);
    const scan = (examId: string, slotId: string, qrToken: string, who = 'portal') =>
      call(who, 'POST', `${ADMIN}/attendance/scan`, { examId, slotId, qrToken });

    const wrongSlot = await scan(exam, otherSlot, person.token);
    expect(wrongSlot.statusCode).toBe(409);
    expect(errorOf(wrongSlot).code).toBe('WRONG_SLOT');

    const otherExam = await createExam();
    const wrongExam = await scan(otherExam, slot, person.token);
    expect(wrongExam.statusCode).toBe(409);
    expect(errorOf(wrongExam).code).toBe('WRONG_EXAM');

    const forged = await scan(exam, slot, `${person.token.slice(0, -4)}AAAA`);
    expect(errorOf(forged).code).toBe('ADMIT_CARD_INVALID');
    expect(errorOf(await scan(exam, slot, 'not-a-token-at-all')).code).toBe('ADMIT_CARD_INVALID');

    await sql`update level3_admit_cards set status = 'SUPERSEDED' where id = ${person.cardId}`.execute(
      database.db,
    );
    const superseded = await scan(exam, slot, person.token);
    expect(errorOf(superseded).code).toBe('ADMIT_CARD_INVALID');
    expect(superseded.statusCode).toBe(409);

    // A slot that ended yesterday is outside the scan window.
    const pastSlot = await createSlot(venue, day(-1), '08:30', '09:00', '23:59');
    const past = await allocate(exam, venue, pastSlot);
    const outside = await scan(exam, pastSlot, past.token);
    expect(outside.statusCode).toBe(409);
    expect(errorOf(outside).code).toBe('OUTSIDE_SCAN_WINDOW');
    const nothing = await sql<{ n: string }>`
      select count(*) as n from level3_attendance where exam_id = ${exam} and status = 'PRESENT'`.execute(
      database.db,
    );
    expect(Number(nothing.rows[0]?.n)).toBe(0);
  });

  it('checks the caller and the exam on every attendance endpoint', async () => {
    const f = await flow(1);
    const person = f.people[0] as Person;
    const body = { examId: f.exam, slotId: f.slot, qrToken: person.token };
    expect((await call(null, 'POST', `${ADMIN}/attendance/scan`, body)).statusCode).toBe(401);
    expect((await call('schoolAdminA', 'POST', `${ADMIN}/attendance/scan`, body)).statusCode).toBe(
      403,
    );
    expect((await call(person.name, 'POST', `${ADMIN}/attendance/scan`, body)).statusCode).toBe(
      403,
    );
    expect((await call('portalOther', 'POST', `${ADMIN}/attendance/scan`, body)).statusCode).toBe(
      404,
    );
    expect(
      (
        await call('schoolAdminA', 'POST', `${ADMIN}/attendance/manual`, {
          examId: f.exam,
          allocationId: person.allocationId,
          status: 'PRESENT',
          reason: 'no way',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await call(null, 'GET', `${ADMIN}/attendance/summary?examId=${f.exam}`)).statusCode,
    ).toBe(401);
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/attendance/summary?examId=${f.exam}`)).statusCode,
    ).toBe(404);
    expect(
      (await call('portal', 'GET', `${ADMIN}/attendance/summary?examId=nope`)).statusCode,
    ).toBe(400);
  });

  // ==============================================================================================
  // Manual attendance, summary, finalization
  // ==============================================================================================

  it('marks manually with a reason, idempotently, and needs the correction permission to revert', async () => {
    const f = await flow(2);
    const [a, b] = f.people as [Person, Person];

    expect((await mark('portal', f.exam, a.allocationId, 'PRESENT', 'no')).statusCode).toBe(400);
    const present = data<Record<string, unknown>>(
      await mark('portal', f.exam, a.allocationId, 'PRESENT'),
    );
    expect(present).toMatchObject({ attendanceStatus: 'PRESENT', method: 'MANUAL' });
    // Repeating the same mark is a no-op: one history row.
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    const history = await sql<{ n: string }>`
      select count(*) as n from level3_attendance_history h
      join level3_attendance att on att.id = h.attendance_id where att.allocation_id = ${a.allocationId}`.execute(
      database.db,
    );
    expect(Number(history.rows[0]?.n)).toBe(1);

    // PRESENT -> ABSENT is a correction.
    const denied = await mark('noCorrect', f.exam, a.allocationId, 'ABSENT', 'wrong person');
    expect(denied.statusCode).toBe(403);
    expect(errorOf(denied).code).toBe('CORRECTION_REQUIRED');
    data(await mark('portal', f.exam, a.allocationId, 'ABSENT', 'Marked by mistake'));
    const corrected = await sql<{ correction: boolean }>`
      select h.correction from level3_attendance_history h
      join level3_attendance att on att.id = h.attendance_id
      where att.allocation_id = ${a.allocationId} order by h.changed_at desc limit 1`.execute(
      database.db,
    );
    expect(corrected.rows[0]?.correction).toBe(true);

    // An allocation of another exam is not found; ABSENT then PRESENT needs no correction.
    const other = await flow(1);
    expect(
      (await mark('portal', f.exam, (other.people[0] as Person).allocationId, 'PRESENT'))
        .statusCode,
    ).toBe(404);
    data(await mark('noCorrect', f.exam, b.allocationId, 'ABSENT', 'Did not report'));
    data(await mark('noCorrect', f.exam, b.allocationId, 'PRESENT', 'Arrived late'));
  });

  it('summarizes, lists and searches attendance, and isolates a school administrator', async () => {
    const f = await flow(4, { school: [schools.a, schools.a, schools.b, schools.b] });
    const [p1, p2, p3] = f.people as [Person, Person, Person, Person];
    data(await mark('portal', f.exam, p1.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, p2.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, p3.allocationId, 'ABSENT', 'Did not report'));

    const summary = data<Record<string, unknown>>(
      await call('portal', 'GET', `${ADMIN}/attendance/summary?examId=${f.exam}`),
    );
    expect(summary).toEqual({
      totalAllocated: 4,
      present: 2,
      absent: 1,
      pending: 1,
      attendancePercentage: 50,
      finalized: false,
    });
    const bySlot = data<{ totalAllocated: number }>(
      await call(
        'portal',
        'GET',
        `${ADMIN}/attendance/summary?examId=${f.exam}&slotId=${f.slot}&venueId=${f.venue}`,
      ),
    );
    expect(bySlot.totalAllocated).toBe(4);

    const list = data<{
      items: { rollNumber: string; attendanceStatus: string }[];
      pagination: { totalItems: number };
    }>(
      await call(
        'portal',
        'GET',
        `${ADMIN}/attendance/students?examId=${f.exam}&pageSize=2&page=1`,
      ),
    );
    expect(list.items).toHaveLength(2);
    expect(list.pagination.totalItems).toBe(4);
    const pending = data<{ items: unknown[] }>(
      await call('portal', 'GET', `${ADMIN}/attendance/students?examId=${f.exam}&status=PENDING`),
    );
    expect(pending.items).toHaveLength(1);
    const byRoll = data<{ items: { rollNumber: string }[] }>(
      await call(
        'portal',
        'GET',
        `${ADMIN}/attendance/students?examId=${f.exam}&search=${p1.roll}`,
      ),
    );
    expect(byRoll.items.map((item) => item.rollNumber)).toEqual([p1.roll]);

    // A school administrator sees only their own school's students.
    const school = data<{ items: { studentId: string }[]; pagination: { totalItems: number } }>(
      await call('schoolAdminA', 'GET', `${ADMIN}/attendance/students?examId=${f.exam}`),
    );
    expect(school.pagination.totalItems).toBe(2);
    expect(school.items.map((item) => item.studentId).sort()).toEqual([p1.id, p2.id].sort());
    const schoolSummary = data<{ totalAllocated: number; present: number }>(
      await call('schoolAdminB', 'GET', `${ADMIN}/attendance/summary?examId=${f.exam}`),
    );
    expect(schoolSummary).toMatchObject({ totalAllocated: 2, present: 0 });
  });

  it('finalizes attendance only after the slot ended, resolves pending as absent and locks it', async () => {
    // A slot that is still running cannot be finalized.
    const live = await createExam();
    const venue = await createVenue(live);
    const todaySlot = await createSlot(venue, day(0));
    await allocate(live, venue, todaySlot);
    const early = await finalizeAttendance(live);
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).code).toBe('SLOT_NOT_COMPLETED');

    const f = await flow(3);
    const [a, b, c] = f.people as [Person, Person, Person];
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    const done = data<{ finalizedCount: number; markedAbsent: number }>(
      await finalizeAttendance(f.exam),
    );
    expect(done).toEqual({ finalizedCount: 3, markedAbsent: 2 });
    const statuses = await sql<{ status: string }>`
      select status from level3_attendance where exam_id = ${f.exam} order by status`.execute(
      database.db,
    );
    expect(statuses.rows.map((row) => row.status)).toEqual(['ABSENT', 'ABSENT', 'PRESENT']);
    // Idempotent.
    expect(data(await finalizeAttendance(f.exam))).toEqual({ finalizedCount: 0, markedAbsent: 0 });
    expect(
      data<{ finalized: boolean }>(
        await call('portal', 'GET', `${ADMIN}/attendance/summary?examId=${f.exam}`),
      ).finalized,
    ).toBe(true);

    // Finalized records need the correction permission, normal edits are refused.
    const locked = await mark('noCorrect', f.exam, b.allocationId, 'PRESENT', 'Late arrival');
    expect(locked.statusCode).toBe(403);
    expect(errorOf(locked).code).toBe('CORRECTION_REQUIRED');
    const fixed = data<{ attendanceStatus: string }>(
      await mark('portal', f.exam, b.allocationId, 'PRESENT', 'Late arrival confirmed'),
    );
    expect(fixed.attendanceStatus).toBe('PRESENT');
    expect(
      (await mark('noCorrect', f.exam, c.allocationId, 'PRESENT', 'Late arrival')).statusCode,
    ).toBe(403);
  });

  it('refuses to finalize attendance with pending students when the policy blocks it', async () => {
    const f = await flow(2);
    data(
      await call('portal', 'PUT', `${ADMIN}/results/config`, {
        examId: f.exam,
        maximumMarks: 100,
        qualifyingPercentage: 40,
        tieBreaker: 'NONE',
        winnerCount: 3,
        leaderboardVisibility: 'STUDENTS',
        certificateTypes: 'QUALIFIED',
        pendingAttendancePolicy: 'BLOCK',
      }),
    );
    data(await mark('portal', f.exam, (f.people[0] as Person).allocationId, 'PRESENT'));
    const blocked = await finalizeAttendance(f.exam);
    expect(blocked.statusCode).toBe(409);
    expect(errorOf(blocked).code).toBe('PENDING_ATTENDANCE');
    data(
      await mark(
        'portal',
        f.exam,
        (f.people[1] as Person).allocationId,
        'ABSENT',
        'Did not report',
      ),
    );
    expect(data<{ finalizedCount: number }>(await finalizeAttendance(f.exam)).finalizedCount).toBe(
      2,
    );
  });

  // ==============================================================================================
  // Result entry
  // ==============================================================================================

  it('reads and saves the result settings with defaults and validation', async () => {
    const f = await flow(1);
    const config = data<Record<string, unknown>>(
      await call('portal', 'GET', `${ADMIN}/results/config?examId=${f.exam}`),
    );
    expect(config).toMatchObject({
      maximumMarks: 100,
      qualifyingPercentage: 40,
      tieBreaker: 'NONE',
      winnerCount: 3,
      leaderboardVisibility: 'STUDENTS',
      allowPartialImport: false,
      certificateTypes: 'QUALIFIED',
      pendingAttendancePolicy: 'MARK_ABSENT',
    });
    const body = {
      examId: f.exam,
      maximumMarks: 50,
      qualifyingPercentage: 60,
      tieBreaker: 'LEVEL2_SCORE',
      winnerCount: 2,
      runnerUpCount: 1,
      leaderboardVisibility: 'PUBLIC',
      allowPartialImport: true,
      certificateTypes: 'ALL_PARTICIPANTS',
    };
    const saved = data<Record<string, unknown>>(
      await call('portal', 'PUT', `${ADMIN}/results/config`, body),
    );
    expect(saved).toMatchObject({
      maximumMarks: 50,
      qualifyingPercentage: 60,
      tieBreaker: 'LEVEL2_SCORE',
    });
    const bad = await call('portal', 'PUT', `${ADMIN}/results/config`, {
      ...body,
      resultEntryOpensAt: '2026-12-02T10:00:00Z',
      resultEntryClosesAt: '2026-12-01T10:00:00Z',
    });
    expect(bad.statusCode).toBe(400);
    expect(
      (await call('schoolAdminA', 'GET', `${ADMIN}/results/config?examId=${f.exam}`)).statusCode,
    ).toBe(403);
    expect((await call('schoolAdminA', 'PUT', `${ADMIN}/results/config`, body)).statusCode).toBe(
      403,
    );
    // Marks cannot change once results were entered.
    data(await mark('portal', f.exam, (f.people[0] as Person).allocationId, 'PRESENT'));
    data(await saveResult(f.exam, (f.people[0] as Person).id, 40));
    const locked = await call('portal', 'PUT', `${ADMIN}/results/config`, {
      ...body,
      maximumMarks: 80,
    });
    expect(locked.statusCode).toBe(409);
  });

  it('validates every score on the server and keeps every version of a draft', async () => {
    const f = await flow(3);
    const [a, b] = f.people as [Person, Person, Person];
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, b.allocationId, 'ABSENT', 'Did not report'));

    // Only present students can receive a result.
    expect(errorOf(await saveResult(f.exam, b.id, 50)).code).toBe('NOT_PRESENT');
    expect(errorOf(await saveResult(f.exam, (f.people[2] as Person).id, 50)).code).toBe(
      'NOT_PRESENT',
    );
    expect((await saveResult(f.exam, randomUUID(), 50)).statusCode).toBe(404);

    for (const bad of [101, -1, 82.555]) {
      const response = await saveResult(f.exam, a.id, bad);
      expect(response.statusCode, String(bad)).toBe(400);
      expect(errorOf(response).details?.[0]?.field).toBe('score');
    }
    const textScore = await call('portal', 'POST', `${ADMIN}/results`, {
      examId: f.exam,
      studentId: a.id,
      score: '82',
    });
    expect(textScore.statusCode).toBe(400);

    const saved = data<Record<string, unknown>>(await saveResult(f.exam, a.id, 82));
    expect(saved).toEqual({ studentId: a.id, score: 82, percentage: 82, resultStatus: 'DRAFT' });
    data(await saveResult(f.exam, a.id, 84.5));
    const stored = await sql<{ version: number; score: string; n: string }>`
      select r.version, r.score, (select count(*) from level3_result_history where result_id = r.id) as n
      from level3_results r where r.exam_id = ${f.exam} and r.student_id = ${a.id}`.execute(
      database.db,
    );
    expect(stored.rows[0]).toMatchObject({ version: 2, score: '84.50', n: '2' });

    const list = data<{
      items: { studentId: string; resultStatus: string; score: number | null }[];
      summary: Record<string, unknown>;
    }>(await call('portal', 'GET', `${ADMIN}/results?examId=${f.exam}`));
    const by = Object.fromEntries(list.items.map((item) => [item.studentId, item]));
    expect(by[a.id]).toMatchObject({ resultStatus: 'DRAFT', score: 84.5 });
    expect(by[b.id]).toMatchObject({ resultStatus: 'ABSENT', score: null });
    expect(by[(f.people[2] as Person).id]).toMatchObject({ resultStatus: 'PENDING' });
    expect(list.summary).toMatchObject({
      eligible: 1,
      entered: 1,
      pending: 0,
      rankingStatus: 'NOT_CALCULATED',
    });
    const detail = data<Record<string, unknown>>(
      await call('portal', 'GET', `${ADMIN}/results/${a.id}?examId=${f.exam}`),
    );
    expect(detail).toMatchObject({
      studentId: a.id,
      rollNumber: a.roll,
      resultStatus: 'DRAFT',
      maximumMarks: 100,
    });
    expect(
      (
        await call('schoolAdminA', 'POST', `${ADMIN}/results`, {
          examId: f.exam,
          studentId: a.id,
          score: 1,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await call('portalOther', 'POST', `${ADMIN}/results`, {
          examId: f.exam,
          studentId: a.id,
          score: 1,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('refuses result entry outside the configured window', async () => {
    const f = await flow(1);
    const a = f.people[0] as Person;
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    const config = (extra: Record<string, unknown>) =>
      call('portal', 'PUT', `${ADMIN}/results/config`, {
        examId: f.exam,
        maximumMarks: 100,
        qualifyingPercentage: 40,
        tieBreaker: 'NONE',
        winnerCount: 3,
        leaderboardVisibility: 'STUDENTS',
        certificateTypes: 'QUALIFIED',
        ...extra,
      });
    data(await config({ resultEntryOpensAt: new Date(Date.now() + 3_600_000).toISOString() }));
    const early = await saveResult(f.exam, a.id, 50);
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).code).toBe('RESULT_ENTRY_CLOSED');
    data(
      await config({
        resultEntryOpensAt: new Date(Date.now() - 7_200_000).toISOString(),
        resultEntryClosesAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
    );
    expect(errorOf(await saveResult(f.exam, a.id, 50)).code).toBe('RESULT_ENTRY_CLOSED');
    data(await config({}));
    data(await saveResult(f.exam, a.id, 50));
  });

  it('finalizes only with finalized attendance and a result for every present student', async () => {
    const f = await flow(3);
    const [a, b] = f.people as [Person, Person, Person];
    const finalizeResults = () =>
      call('portal', 'POST', `${ADMIN}/results/finalize`, { examId: f.exam });
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, b.allocationId, 'PRESENT'));
    data(await saveResult(f.exam, a.id, 70));

    const early = await finalizeResults();
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).code).toBe('ATTENDANCE_NOT_FINALIZED');

    data(await finalizeAttendance(f.exam));
    const missing = await finalizeResults();
    expect(missing.statusCode).toBe(409);
    expect(errorOf(missing).code).toBe('RESULTS_INCOMPLETE');
    expect(errorOf(missing).details?.some((detail) => detail.issue.startsWith(b.roll))).toBe(true);

    data(await saveResult(f.exam, b.id, 55));
    const done = data<{ unchanged: boolean; finalized: number }>(await finalizeResults());
    expect(done).toEqual({ unchanged: false, finalized: 2 });
    expect(data<{ unchanged: boolean }>(await finalizeResults()).unchanged).toBe(true);

    // The absent student got an ABSENT result row; finalized results are read-only.
    const rows = await sql<{ result_status: string }>`
      select result_status from level3_results where exam_id = ${f.exam} order by result_status`.execute(
      database.db,
    );
    expect(rows.rows.map((row) => row.result_status)).toEqual(['ABSENT', 'FINALIZED', 'FINALIZED']);
    const locked = await saveResult(f.exam, a.id, 99);
    expect(locked.statusCode).toBe(409);
    expect(errorOf(locked).code).toBe('RESULT_FINALIZED');
  });

  it('corrects a finalized result only with the correction permission, with history, until published', async () => {
    const f = await flow(2);
    const [a] = f.people as [Person, Person];
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, (f.people[1] as Person).allocationId, 'PRESENT'));
    data(await finalizeAttendance(f.exam));
    data(await saveResult(f.exam, a.id, 60));
    data(await saveResult(f.exam, (f.people[1] as Person).id, 50));
    const resultOf = async () =>
      (
        await sql<{ id: string }>`
          select id from level3_results where exam_id = ${f.exam} and student_id = ${a.id}`.execute(
          database.db,
        )
      ).rows[0]?.id ?? '';
    const correct = (who: string, score: number, reason = 'Re-checked the answer sheet') =>
      call(who, 'PUT', `${ADMIN}/results/${resultId}/correct`, { score, reason });
    let resultId = await resultOf();

    // A draft is saved, not corrected.
    expect((await correct('portal', 65)).statusCode).toBe(409);
    data(await call('portal', 'POST', `${ADMIN}/results/finalize`, { examId: f.exam }));

    expect((await correct('noCorrect', 65)).statusCode).toBe(403);
    expect((await correct('schoolAdminA', 65)).statusCode).toBe(403);
    expect((await correct('portal', 65, 'no')).statusCode).toBe(400);
    expect((await correct('portal', 101)).statusCode).toBe(400);
    const fixed = data<Record<string, unknown>>(await correct('portal', 65));
    expect(fixed).toMatchObject({ score: 65, percentage: 65, resultStatus: 'FINALIZED' });
    const history = await sql<{ action: string; version: number; reason: string | null }>`
      select action, version, reason from level3_result_history
      where result_id = ${resultId} order by version`.execute(database.db);
    expect(history.rows.at(-1)).toMatchObject({
      action: 'CORRECTED',
      version: 2,
      reason: 'Re-checked the answer sheet',
    });

    // A calculated ranking becomes stale after a correction, and publishing needs a fresh one.
    data(await call('portal', 'POST', `${ADMIN}/rankings/calculate`, { examId: f.exam }));
    data(await correct('portal', 66));
    const stale = data<{ summary: { status: string } }>(
      await call('portal', 'GET', `${ADMIN}/rankings?examId=${f.exam}`),
    );
    expect(stale.summary.status).toBe('STALE');
    const blocked = await call('portal', 'POST', `${ADMIN}/results/publish`, { examId: f.exam });
    expect(blocked.statusCode).toBe(409);
    expect(errorOf(blocked).code).toBe('RANKING_NOT_READY');
    data(await call('portal', 'POST', `${ADMIN}/rankings/calculate`, { examId: f.exam }));
    data(await call('portal', 'POST', `${ADMIN}/results/publish`, { examId: f.exam }));
    resultId = await resultOf();
    const published = await correct('portal', 70);
    expect(published.statusCode).toBe(409);
    expect(errorOf(published).code).toBe('RESULT_PUBLISHED');
  });

  // ==============================================================================================
  // Excel import
  // ==============================================================================================

  it('downloads a template tied to the exam with the present students pre-filled', async () => {
    const f = await flow(3);
    const [a, b] = f.people as [Person, Person, Person];
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, b.allocationId, 'ABSENT', 'Did not report'));
    const response = await call(
      'portal',
      'GET',
      `${ADMIN}/results/import-template?examId=${f.exam}`,
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain(XLSX);
    expect(response.headers['content-disposition']).toContain('attachment');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(response.rawBody as unknown as ExcelJS.Buffer);
    const sheet = book.getWorksheet('Results');
    expect((sheet?.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Roll Number',
      'Application Number',
      'Score',
      'Remarks',
    ]);
    expect(sheet?.getRow(2).getCell(1).value).toBe(a.roll);
    expect(sheet?.getRow(2).getCell(2).value).toBe(appNumber(a.id));
    expect(sheet?.rowCount).toBe(2);
    expect(book.getWorksheet('Exam')?.getCell('A2').value).toBe(f.exam);
    expect(
      (await call('schoolAdminA', 'GET', `${ADMIN}/results/import-template?examId=${f.exam}`))
        .statusCode,
    ).toBe(403);
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/results/import-template?examId=${f.exam}`))
        .statusCode,
    ).toBe(404);
  });

  it('validates an upload row by row, reports the errors and imports nothing until confirmed', async () => {
    const f = await flow(6);
    const [a, b, c, d, e, g] = f.people as [Person, Person, Person, Person, Person, Person];
    for (const person of [a, b, c, d, e])
      data(await mark('portal', f.exam, person.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, g.allocationId, 'ABSENT', 'Did not report'));
    const file = await workbook(
      [
        [a.roll, appNumber(a.id), 82, 'ok'],
        [b.roll, appNumber(b.id), 110, null],
        ['L3-09999', 'APP-00000000', 50, null],
        [c.roll, appNumber(c.id), 'abc', null],
        [d.roll, appNumber(d.id), 70, null],
        [d.roll, appNumber(d.id), 71, null],
        [g.roll, appNumber(g.id), 60, null],
        [e.roll, appNumber(e.id), { formula: '1+1' }, null],
      ],
      { examId: f.exam },
    );
    const uploaded = data<{
      importId: string;
      totalRows: number;
      validRows: number;
      invalidRows: number;
      status: string;
      errors: { row: number; field: string; value: string | null; message: string }[];
    }>(await upload('portal', { examId: f.exam, file }), 201);
    expect(uploaded).toMatchObject({
      totalRows: 8,
      validRows: 1,
      invalidRows: 7,
      status: 'VALIDATION_COMPLETED',
    });
    const messages = (row: number) =>
      uploaded.errors.filter((error) => error.row === row).map((error) => error.message);
    expect(messages(3)).toEqual(['Score cannot exceed maximum marks.']);
    expect(messages(4)).toEqual(['Student is not allocated to this Level 3 exam.']);
    expect(messages(5)).toEqual(['Score must be a number.']);
    expect(messages(8)).toEqual(['Student was not marked present.']);
    expect(messages(6)[0]).toContain('Duplicate roll number');
    expect(messages(9)).toEqual([
      'Formulas are not allowed. Enter the plain value.',
      'Score is required.',
    ]);
    expect(uploaded.errors.find((error) => error.row === 3)).toMatchObject({
      field: 'Score',
      value: '110',
    });

    // Nothing was written yet, and the status can be read back.
    const none = await sql<{
      n: string;
    }>`select count(*) as n from level3_results where exam_id = ${f.exam}`.execute(database.db);
    expect(Number(none.rows[0]?.n)).toBe(0);
    const status = data<{ invalidRows: number }>(
      await call('portal', 'GET', `${ADMIN}/results/import/${uploaded.importId}`),
    );
    expect(status.invalidRows).toBe(7);
    const report = await call(
      'portal',
      'GET',
      `${ADMIN}/results/import/${uploaded.importId}/errors`,
    );
    expect(report.statusCode).toBe(200);
    expect(report.headers['content-type']).toContain(XLSX);
    const reportBook = new ExcelJS.Workbook();
    await reportBook.xlsx.load(report.rawBody as unknown as ExcelJS.Buffer);
    expect(reportBook.getWorksheet('Errors')?.rowCount).toBeGreaterThan(7);

    // With errors the import is refused unless a partial import is requested AND enabled.
    const refused = await call(
      'portal',
      'POST',
      `${ADMIN}/results/import/${uploaded.importId}/confirm`,
      { allowPartial: false },
    );
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).code).toBe('IMPORT_HAS_ERRORS');
    const notEnabled = await call(
      'portal',
      'POST',
      `${ADMIN}/results/import/${uploaded.importId}/confirm`,
      { allowPartial: true },
    );
    expect(notEnabled.statusCode).toBe(409);
    expect(errorOf(notEnabled).details?.[0]?.field).toBe('allowPartial');
    data(
      await call('portal', 'PUT', `${ADMIN}/results/config`, {
        examId: f.exam,
        maximumMarks: 100,
        qualifyingPercentage: 40,
        tieBreaker: 'NONE',
        winnerCount: 3,
        leaderboardVisibility: 'STUDENTS',
        certificateTypes: 'QUALIFIED',
        allowPartialImport: true,
      }),
    );
    const confirm = () =>
      call('portal', 'POST', `${ADMIN}/results/import/${uploaded.importId}/confirm`, {
        allowPartial: true,
      });
    expect(data(await confirm())).toEqual({ processed: 1, failed: 7, status: 'COMPLETED' });
    // Confirming again returns the stored summary and writes nothing more.
    expect(data(await confirm())).toEqual({ processed: 1, failed: 7, status: 'COMPLETED' });
    const written = await sql<{
      score: string;
      result_status: string;
      source: string;
      version: number;
    }>`
      select score, result_status, source, version from level3_results where exam_id = ${f.exam}`.execute(
      database.db,
    );
    expect(written.rows).toEqual([
      { score: '82.00', result_status: 'DRAFT', source: 'IMPORT', version: 1 },
    ]);
    const history = await sql<{ action: string }>`
      select h.action from level3_result_history h join level3_results r on r.id = h.result_id
      where r.exam_id = ${f.exam}`.execute(database.db);
    expect(history.rows).toEqual([{ action: 'IMPORTED' }]);
  });

  it('imports a clean file in one transaction and a second file updates drafts with new versions', async () => {
    const f = await flow(2);
    const [a, b] = f.people as [Person, Person];
    for (const person of [a, b]) data(await mark('portal', f.exam, person.allocationId, 'PRESENT'));
    const clean = await workbook(
      [
        [a.roll, appNumber(a.id), 71.5, 'first'],
        [b.roll, appNumber(b.id), 40, null],
      ],
      { examId: f.exam },
    );
    const first = data<{ importId: string; status: string; invalidRows: number }>(
      await upload('portal', { examId: f.exam, file: clean }),
      201,
    );
    expect(first).toMatchObject({ status: 'VALIDATION_COMPLETED', invalidRows: 0 });
    expect(
      data(
        await call('portal', 'POST', `${ADMIN}/results/import/${first.importId}/confirm`, {
          allowPartial: false,
        }),
      ),
    ).toEqual({ processed: 2, failed: 0, status: 'COMPLETED' });

    const second = await workbook([[a.roll, appNumber(a.id), 90, 'corrected']], { examId: f.exam });
    const again = data<{ importId: string }>(
      await upload('portal', { examId: f.exam, file: second }),
      201,
    );
    data(
      await call('portal', 'POST', `${ADMIN}/results/import/${again.importId}/confirm`, {
        allowPartial: false,
      }),
    );
    const rows = await sql<{ score: string; version: number; remarks: string | null }>`
      select score, version, remarks from level3_results
      where exam_id = ${f.exam} and student_id = ${a.id}`.execute(database.db);
    expect(rows.rows[0]).toMatchObject({ score: '90.00', version: 2, remarks: 'corrected' });

    // After finalization an import is refused as invalid rows and nothing is overwritten.
    data(await finalizeAttendance(f.exam));
    data(await call('portal', 'POST', `${ADMIN}/results/finalize`, { examId: f.exam }));
    const late = data<{ invalidRows: number; errors: { message: string }[] }>(
      await upload('portal', {
        examId: f.exam,
        file: await workbook([[a.roll, appNumber(a.id), 10, null]], { examId: f.exam }),
      }),
      201,
    );
    expect(late.invalidRows).toBe(1);
    expect(late.errors[0]?.message).toBe(
      'The result is already finalized and cannot be overwritten.',
    );
  });

  it('refuses unsafe uploads: type, size, structure, another exam, rows and the wrong caller', async () => {
    const f = await flow(1);
    const a = f.people[0] as Person;
    data(await mark('portal', f.exam, a.allocationId, 'PRESENT'));
    const good = await workbook([[a.roll, appNumber(a.id), 50, null]], { examId: f.exam });

    expect((await upload(null, { examId: f.exam, file: good })).statusCode).toBe(401);
    expect((await upload('schoolAdminA', { examId: f.exam, file: good })).statusCode).toBe(403);
    expect((await upload('portalOther', { examId: f.exam, file: good })).statusCode).toBe(404);
    expect((await upload('portal', { examId: f.exam })).statusCode).toBe(400);
    expect((await upload('portal', { examId: 'not-a-uuid', file: good })).statusCode).toBe(400);
    expect(
      (await upload('portal', { examId: f.exam, file: Buffer.from('a,b\n1,2'), fileName: 'r.csv' }))
        .statusCode,
    ).toBe(415);
    expect(
      (
        await upload('portal', {
          examId: f.exam,
          file: Buffer.from('MZ not a zip'),
          fileName: 'r.xlsx',
        })
      ).statusCode,
    ).toBe(415);
    expect(
      (
        await upload('portal', {
          examId: f.exam,
          file: Buffer.from('PK\u0003\u0004 broken zip'),
          fileName: 'r.xlsx',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await upload('portal', {
          examId: f.exam,
          file: Buffer.alloc(5 * 1024 * 1024 + 10, 1),
          fileName: 'big.xlsx',
        })
      ).statusCode,
    ).toBe(413);

    const otherExam = await createExam();
    const wrongTemplate = await upload('portal', {
      examId: f.exam,
      file: await workbook([[a.roll, appNumber(a.id), 50, null]], { examId: otherExam }),
    });
    expect(wrongTemplate.statusCode).toBe(400);
    const noColumns = await upload('portal', {
      examId: f.exam,
      file: await workbook([[a.roll, 50]], { header: ['Roll Number', 'Score'] }),
    });
    expect(noColumns.statusCode).toBe(400);
    expect(errorOf(noColumns).message).toContain('Application Number');
    const empty = await upload('portal', {
      examId: f.exam,
      file: await workbook([], { examId: f.exam }),
    });
    expect(empty.statusCode).toBe(400);
    // A file without the hidden sheet (built by hand) is still accepted.
    data(
      await upload('portal', {
        examId: f.exam,
        file: await workbook([[a.roll, appNumber(a.id), 50, null]]),
      }),
      201,
    );

    // Another organization cannot read the import, and an unknown id is not found.
    const imported = data<{ importId: string }>(
      await upload('portal', { examId: f.exam, file: good }),
      201,
    );
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/results/import/${imported.importId}`)).statusCode,
    ).toBe(404);
    expect(
      (await call('portal', 'GET', `${ADMIN}/results/import/${randomUUID()}`)).statusCode,
    ).toBe(404);
    expect(
      (
        await call(
          'schoolAdminA',
          'POST',
          `${ADMIN}/results/import/${imported.importId}/confirm`,
          {},
        )
      ).statusCode,
    ).toBe(403);
  });

  // ==============================================================================================
  // Ranking, publication, certificates, student view
  // ==============================================================================================

  /** Four present students (two tied at 90), one absent, one pending (becomes absent). */
  async function ranked() {
    const f = await flow(6, {
      school: [schools.a, schools.a, schools.b, schools.b, schools.a, schools.a],
      category: [categoryA, categoryA, categoryB, categoryA, categoryA, categoryA],
    });
    const [s1, s2, s3, s4, s5] = f.people as [Person, Person, Person, Person, Person, Person];
    for (const person of [s1, s2, s3, s4])
      data(await mark('portal', f.exam, person.allocationId, 'PRESENT'));
    data(await mark('portal', f.exam, s5.allocationId, 'ABSENT', 'Did not report'));
    data(await finalizeAttendance(f.exam));
    data(await saveResult(f.exam, s1.id, 90));
    data(await saveResult(f.exam, s2.id, 90));
    data(await saveResult(f.exam, s3.id, 70));
    data(await saveResult(f.exam, s4.id, 35));
    return f;
  }

  const finalizeAll = (exam: string) =>
    call('portal', 'POST', `${ADMIN}/results/finalize`, { examId: exam });
  const calculate = (exam: string) =>
    call('portal', 'POST', `${ADMIN}/rankings/calculate`, { examId: exam });
  const publish = (exam: string) =>
    call('portal', 'POST', `${ADMIN}/results/publish`, { examId: exam });

  it('calculates ranks with ties, category and school ranks, winners and the qualified outcome', async () => {
    const f = await ranked();
    const [s1, s2, s3, s4, s5, s6] = f.people as [Person, Person, Person, Person, Person, Person];

    // Ranking needs finalized results.
    const early = await calculate(f.exam);
    expect(early.statusCode).toBe(409);
    expect(errorOf(early).code).toBe('RESULTS_NOT_FINALIZED');
    expect(errorOf(await publish(f.exam)).code).toBe('RESULTS_NOT_FINALIZED');
    data(await finalizeAll(f.exam));

    const result = data<{ rankingVersion: number; ranked: number; qualified: number }>(
      await calculate(f.exam),
    );
    expect(result).toEqual({ rankingVersion: 1, ranked: 4, qualified: 3 });
    const list = data<{
      items: {
        studentId: string;
        rank: number | null;
        categoryRank: number | null;
        schoolRank: number | null;
        result: string;
        winnerType: string | null;
        score: number | null;
        category: string | null;
        rollNumber: string;
      }[];
      pagination: { totalItems: number };
      summary: {
        ranked: number;
        qualified: number;
        rankingVersion: number;
        status: string;
        calculatedAt: string;
      };
    }>(await call('portal', 'GET', `${ADMIN}/rankings?examId=${f.exam}`));
    const by = Object.fromEntries(list.items.map((item) => [item.studentId, item]));
    expect(by[s1.id]).toMatchObject({
      rank: 1,
      categoryRank: 1,
      schoolRank: 1,
      result: 'QUALIFIED',
      winnerType: 'FIRST',
      score: 90,
      rollNumber: s1.roll,
    });
    expect(by[s2.id]).toMatchObject({
      rank: 1,
      categoryRank: 1,
      schoolRank: 1,
      winnerType: 'FIRST',
    });
    expect(by[s3.id]).toMatchObject({
      rank: 3,
      categoryRank: 1,
      schoolRank: 1,
      result: 'QUALIFIED',
      winnerType: 'THIRD',
    });
    expect(by[s4.id]).toMatchObject({
      rank: 4,
      categoryRank: 3,
      schoolRank: 2,
      result: 'NOT_QUALIFIED',
      winnerType: null,
    });
    expect(by[s5.id]).toMatchObject({ rank: null, result: 'ABSENT', score: null });
    expect(by[s6.id]).toMatchObject({ rank: null, result: 'ABSENT' });
    expect(list.items.map((item) => item.rank)).toEqual([1, 1, 3, 4, null, null]);
    expect(list.summary).toMatchObject({
      ranked: 4,
      qualified: 3,
      rankingVersion: 1,
      status: 'CALCULATED',
    });
    expect(typeof list.summary.calculatedAt).toBe('string');

    // Recalculating is idempotent in content and bumps the version.
    expect(data<{ rankingVersion: number }>(await calculate(f.exam)).rankingVersion).toBe(2);
    const again = data<{ items: { rank: number | null }[] }>(
      await call('portal', 'GET', `${ADMIN}/rankings?examId=${f.exam}`),
    );
    expect(again.items.map((item) => item.rank)).toEqual([1, 1, 3, 4, null, null]);
    // Filters and school isolation.
    const search = data<{ items: unknown[] }>(
      await call('portal', 'GET', `${ADMIN}/rankings?examId=${f.exam}&search=${s3.roll}`),
    );
    expect(search.items).toHaveLength(1);
    const schoolB = data<{ items: { studentId: string }[] }>(
      await call('schoolAdminB', 'GET', `${ADMIN}/rankings?examId=${f.exam}`),
    );
    expect(schoolB.items.map((item) => item.studentId).sort()).toEqual([s3.id, s4.id].sort());
    expect(
      (await call('schoolAdminA', 'POST', `${ADMIN}/rankings/calculate`, { examId: f.exam }))
        .statusCode,
    ).toBe(403);
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/rankings?examId=${f.exam}`)).statusCode,
    ).toBe(404);
  });

  it('breaks ties with the Level 2 score when the tie-breaker is configured', async () => {
    const f = await ranked();
    const [s1, s2] = f.people as [Person, Person];
    for (const [person, level2] of [
      [s1, 60],
      [s2, 80],
    ] as const) {
      await sql`
        insert into level3_shortlists (organization_id, exam_id, student_id, level2_score, level2_rank,
          qualification_status, shortlist_status, criteria_version)
        values (${orgA}, ${f.exam}, ${person.id}, ${level2}, 1, 'QUALIFIED', 'SHORTLISTED', 1)`.execute(
        database.db,
      );
    }
    data(
      await call('portal', 'PUT', `${ADMIN}/results/config`, {
        examId: f.exam,
        maximumMarks: 100,
        qualifyingPercentage: 40,
        tieBreaker: 'LEVEL2_SCORE',
        winnerCount: 3,
        leaderboardVisibility: 'STUDENTS',
        certificateTypes: 'QUALIFIED',
      }),
    );
    data(await finalizeAll(f.exam));
    data(await calculate(f.exam));
    const list = data<{
      items: { studentId: string; rank: number | null; winnerType: string | null }[];
    }>(await call('portal', 'GET', `${ADMIN}/rankings?examId=${f.exam}`));
    const by = Object.fromEntries(list.items.map((item) => [item.studentId, item]));
    expect(by[s2.id]).toMatchObject({ rank: 1, winnerType: 'FIRST' });
    expect(by[s1.id]).toMatchObject({ rank: 2, winnerType: 'SECOND' });
  });

  it('publishes once: students see the result, certificates and notifications are created once', async () => {
    const f = await ranked();
    const [s1, s2, s3, s4, s5] = f.people as [Person, Person, Person, Person, Person, Person];
    const notBefore = data<Record<string, unknown>>(
      await call(s1.name, 'GET', `${STUDENT}/result`),
    );
    expect(notBefore).toEqual({
      published: false,
      message: 'Results will be available after official publication.',
    });
    expect((await call(s1.name, 'GET', `${STUDENT}/certificate`)).statusCode).toBe(404);
    expect((await publish(f.exam)).statusCode).toBe(409);
    data(await finalizeAll(f.exam));
    expect(errorOf(await publish(f.exam)).code).toBe('RANKING_NOT_READY');
    // Rankings cannot change after publication.
    data(await calculate(f.exam));
    expect(
      (await call('schoolAdminA', 'POST', `${ADMIN}/results/publish`, { examId: f.exam }))
        .statusCode,
    ).toBe(403);

    const published = data<{ unchanged: boolean; published: number; certificates: number }>(
      await publish(f.exam),
    );
    // Winners (rank 1, 1, 3) and the qualified students get a certificate; s4 (35%) does not.
    expect(published).toMatchObject({ unchanged: false, certificates: 3 });
    const second = data<{ unchanged: boolean; published: number; certificates: number }>(
      await publish(f.exam),
    );
    expect(second).toEqual({ unchanged: true, published: 0, certificates: 0 });
    const counts = await sql<{ certificates: string; notifications: string }>`
      select (select count(*) from level3_certificates where exam_id = ${f.exam}) as certificates,
             (select count(*) from notifications where user_id = ${s1.id} and title like 'Congratulations, Level 3 winner%') as notifications`.execute(
      database.db,
    );
    expect(counts.rows[0]).toEqual({ certificates: '3', notifications: '1' });
    expect((await calculate(f.exam)).statusCode).toBe(409);
    const results = await sql<{ result_status: string }>`
      select distinct result_status from level3_results where exam_id = ${f.exam} order by 1`.execute(
      database.db,
    );
    expect(results.rows.map((row) => row.result_status)).toEqual(['ABSENT', 'PUBLISHED']);

    const mine = data<Record<string, unknown>>(await call(s1.name, 'GET', `${STUDENT}/result`));
    expect(mine).toMatchObject({
      published: true,
      examId: f.exam,
      rollNumber: s1.roll,
      score: 90,
      maximumMarks: 100,
      percentage: 90,
      rank: 1,
      categoryRank: 1,
      result: 'QUALIFIED',
      winnerType: 'FIRST',
      certificateAvailable: true,
    });
    expect(
      data<Record<string, unknown>>(await call(s2.name, 'GET', `${STUDENT}/result`)),
    ).toMatchObject({ rank: 1 });
    expect(
      data<Record<string, unknown>>(await call(s3.name, 'GET', `${STUDENT}/result`)),
    ).toMatchObject({ winnerType: 'THIRD', certificateAvailable: true });
    expect(
      data<Record<string, unknown>>(await call(s4.name, 'GET', `${STUDENT}/result`)),
    ).toMatchObject({ result: 'NOT_QUALIFIED', winnerType: null, certificateAvailable: false });
    expect(
      data<Record<string, unknown>>(await call(s5.name, 'GET', `${STUDENT}/result`)),
    ).toMatchObject({ result: 'ABSENT', score: null, rank: null });
    // The student endpoints need a student.
    expect((await call(null, 'GET', `${STUDENT}/result`)).statusCode).toBe(401);
    expect((await call('portal', 'GET', `${STUDENT}/result`)).statusCode).toBe(403);
    expect((await call(s4.name, 'GET', `${STUDENT}/certificate`)).statusCode).toBe(404);

    const certificates = data<{
      items: {
        certificateNumber: string;
        type: string;
        rank: number | null;
        studentName: string;
      }[];
      pagination: { totalItems: number };
    }>(await call('portal', 'GET', `${ADMIN}/certificates?examId=${f.exam}`));
    expect(certificates.pagination.totalItems).toBe(3);
    expect(certificates.items.map((item) => item.type).sort()).toEqual([
      'WINNER',
      'WINNER',
      'WINNER',
    ]);
    expect(certificates.items[0]?.certificateNumber).toMatch(/^L3-CERT-\d{4}-\d{6}$/);
    expect(
      data<{ pagination: { totalItems: number } }>(
        await call('schoolAdminB', 'GET', `${ADMIN}/certificates?examId=${f.exam}`),
      ).pagination.totalItems,
    ).toBe(1);
  });

  it('serves the own certificate PDF and verifies certificates publicly with minimum data', async () => {
    const f = await ranked();
    const [s1, , , s4] = f.people as [Person, Person, Person, Person];
    data(await finalizeAll(f.exam));
    data(await calculate(f.exam));
    data(await publish(f.exam));

    const pdf = await call(s1.name, 'GET', `${STUDENT}/certificate`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('attachment');
    expect(pdf.rawBody.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['cache-control']).toContain('no-store');
    expect((await call(s4.name, 'GET', `${STUDENT}/certificate`)).statusCode).toBe(404);

    const number =
      (
        await sql<{ certificate_number: string }>`
        select certificate_number from level3_certificates
        where exam_id = ${f.exam} and student_id = ${s1.id}`.execute(database.db)
      ).rows[0]?.certificate_number ?? '';
    const verified = data<Record<string, unknown>>(
      await call(null, 'GET', `/api/v1/certificates/verify/${number}`),
    );
    expect(verified).toMatchObject({
      valid: true,
      status: 'VALID',
      certificateNumber: number,
      rank: 1,
      achievement: 'First Position',
    });
    expect(Object.keys(verified).sort()).toEqual(
      [
        'achievement',
        'certificateNumber',
        'examName',
        'issueDate',
        'level',
        'rank',
        'status',
        'studentName',
        'valid',
      ].sort(),
    );
    // Only a shortened name is public.
    expect(String(verified.studentName)).toMatch(/^Result [0-9]\.$/);
    const unknown = data<Record<string, unknown>>(
      await call(null, 'GET', '/api/v1/certificates/verify/L3-CERT-2026-999999'),
    );
    expect(unknown).toMatchObject({ valid: false, status: 'NOT_FOUND', studentName: null });
    expect((await call(null, 'GET', '/api/v1/certificates/verify/bad%20number')).statusCode).toBe(
      400,
    );

    await sql`update level3_certificates set status = 'REVOKED' where certificate_number = ${number}`.execute(
      database.db,
    );
    expect(
      data<Record<string, unknown>>(
        await call(null, 'GET', `/api/v1/certificates/verify/${number}`),
      ),
    ).toMatchObject({ valid: false, status: 'REVOKED' });
    expect((await call(s1.name, 'GET', `${STUDENT}/certificate`)).statusCode).toBe(404);
  });

  it('shows the leaderboard from published results only, by visibility, with public names shortened', async () => {
    const f = await ranked();
    const [s1] = f.people as [Person];
    const board = (who: string | null, path = STUDENT) =>
      call(who, 'GET', `${path}/leaderboard?examId=${f.exam}`);
    data(await finalizeAll(f.exam));
    data(await calculate(f.exam));

    // Before publication the leaderboard is empty; nothing leaks.
    expect(data<{ items: unknown[] }>(await board(s1.name)).items).toEqual([]);
    expect((await board(null, PUBLIC)).statusCode).toBe(404);
    data(await publish(f.exam));

    const students = data<{
      items: {
        rank: number;
        studentName: string;
        schoolName: string | null;
        score: number | null;
        winnerType: string | null;
      }[];
      pagination: { totalItems: number };
    }>(await board(s1.name));
    expect(students.pagination.totalItems).toBe(4);
    expect(students.items.map((item) => item.rank)).toEqual([1, 1, 3, 4]);
    expect(students.items[0]?.studentName).toMatch(/^Result Student \d+$/);
    expect(Object.keys(students.items[0] ?? {}).sort()).toEqual([
      'category',
      'rank',
      'schoolName',
      'score',
      'studentName',
      'winnerType',
    ]);
    // Not public by default.
    expect((await board(null, PUBLIC)).statusCode).toBe(404);
    expect((await board(null)).statusCode).toBe(401);
    expect((await board('portal')).statusCode).toBe(403);
    expect(
      (await call('portalOther', 'GET', `${ADMIN}/rankings?examId=${f.exam}`)).statusCode,
    ).toBe(404);

    const config = (visibility: string) =>
      call('portal', 'PUT', `${ADMIN}/results/config`, {
        examId: f.exam,
        maximumMarks: 100,
        qualifyingPercentage: 40,
        tieBreaker: 'NONE',
        winnerCount: 3,
        leaderboardVisibility: visibility,
        certificateTypes: 'QUALIFIED',
      });
    data(await config('PUBLIC'));
    const open = data<{ items: { studentName: string }[] }>(await board(null, PUBLIC));
    expect(open.items).toHaveLength(4);
    expect(open.items.every((item) => /^Result [0-9]\.$/.test(item.studentName))).toBe(true);
    data(await config('NONE'));
    const hidden = await board(s1.name);
    expect(hidden.statusCode).toBe(403);
    expect(errorOf(hidden).code).toBe('LEADERBOARD_HIDDEN');
    expect((await board(null, PUBLIC)).statusCode).toBe(404);
    // A student of another organization cannot read it.
    const outsider = await createUser(ROLES.STUDENT, { organizationId: orgB });
    principals.set('outsider', outsider);
    data(await config('STUDENTS'));
    expect((await board('outsider')).statusCode).toBe(404);
  });

  it('refuses a ranking rule change after publication and never lets a student read another result', async () => {
    const f = await ranked();
    const [s1, s2] = f.people as [Person, Person];
    data(await finalizeAll(f.exam));
    data(await calculate(f.exam));
    data(await publish(f.exam));
    const change = await call('portal', 'PUT', `${ADMIN}/results/config`, {
      examId: f.exam,
      maximumMarks: 100,
      qualifyingPercentage: 50,
      tieBreaker: 'NONE',
      winnerCount: 3,
      leaderboardVisibility: 'STUDENTS',
      certificateTypes: 'QUALIFIED',
    });
    expect(change.statusCode).toBe(409);
    expect(errorOf(change).code).toBe('RESULT_PUBLISHED');
    // Each student only ever gets their own result: there is no id to change.
    const a = data<{ rollNumber: string }>(await call(s1.name, 'GET', `${STUDENT}/result`));
    const b = data<{ rollNumber: string }>(await call(s2.name, 'GET', `${STUDENT}/result`));
    expect(a.rollNumber).toBe(s1.roll);
    expect(b.rollNumber).toBe(s2.roll);
  });

  it('handles a large exam: 300 students imported, finalized, ranked and published', async () => {
    const exam = await createExam();
    const venue = await createVenue(exam);
    const slot = await createSlot(venue, day(-1), '08:30', '09:00', '11:00');
    const ids: { id: string; roll: string }[] = [];
    // Bulk fixture through SQL: students, allocations and present attendance.
    for (let index = 0; index < 300; index += 1) {
      const principal = await createUser(ROLES.STUDENT, {
        schoolId: index % 2 === 0 ? schools.a : schools.b,
      });
      const roll = `L3-${String(index + 1).padStart(5, '0')}`;
      await sql`
        insert into level3_allocations (organization_id, exam_id, student_id, school_id, venue_id, slot_id, roll_number)
        values (${orgA}, ${exam}, ${principal.userId}, ${index % 2 === 0 ? schools.a : schools.b}, ${venue}, ${slot}, ${roll})`.execute(
        database.db,
      );
      ids.push({ id: principal.userId, roll });
    }
    // The first read creates the attendance rows; mark everyone present in one statement.
    await call('portal', 'GET', `${ADMIN}/attendance/summary?examId=${exam}`);
    await sql`update level3_attendance set status = 'PRESENT', attendance_method = 'MANUAL', check_in_time = now() where exam_id = ${exam}`.execute(
      database.db,
    );
    data(await finalizeAttendance(exam));
    const rows = ids.map((entry, index) => [
      entry.roll,
      appNumber(entry.id),
      (index % 100) + 0.5,
      null,
    ]);
    const file = await workbook(rows, { examId: exam });
    const uploaded = data<{ importId: string; validRows: number; invalidRows: number }>(
      await upload('portal', { examId: exam, file }),
      201,
    );
    expect(uploaded).toMatchObject({ validRows: 300, invalidRows: 0 });
    expect(
      data<{ processed: number }>(
        await call('portal', 'POST', `${ADMIN}/results/import/${uploaded.importId}/confirm`, {
          allowPartial: false,
        }),
      ).processed,
    ).toBe(300);
    data(await finalizeAll(exam));
    const result = data<{ ranked: number }>(await calculate(exam));
    expect(result.ranked).toBe(300);
    const published = data<{ certificates: number }>(await publish(exam));
    expect(published.certificates).toBeGreaterThan(0);
    const top = data<{ items: { rank: number | null }[] }>(
      await call('portal', 'GET', `${ADMIN}/rankings?examId=${exam}&pageSize=3`),
    );
    expect(top.items.map((item) => item.rank)).toEqual([1, 1, 1]);
  }, 120_000);
});

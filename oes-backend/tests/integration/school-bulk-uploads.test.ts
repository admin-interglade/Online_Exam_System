import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import ExcelJS from 'exceljs';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import type { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { BulkUploadProcessor } from '../../src/modules/school-bulk-uploads/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Bulk student registration (ADR 0013) against PostgreSQL: template, upload and preview,
 * confirmation, background processing, reports, retry of failed rows, history and isolation.
 * Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/school-admin/bulk-uploads';
const STUDENTS = '/api/v1/school-admin/students';
const HOUR = 3_600_000;
const MAX_ROWS = 25;
const HEADER =
  'Student Name,Date of Birth,Grade,Gender,Parent/Guardian Name,Email,Mobile Number,Address,Guardian Email,Guardian Mobile';

interface Envelope<T> {
  data: T;
}

interface Upload {
  id: string;
  reference: string;
  fileName: string;
  fileFormat: string;
  status: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  reviewRows: number;
  createdCount: number;
  failedCount: number;
  skippedCount: number;
  pendingCount: number;
  ignoredColumns: string[];
  allowedActions: string[];
  reports: string[];
  parent: { id: string; reference: string } | null;
  retries: { id: string }[];
  sameFileAs: { id: string } | null;
  parentFailedRows: number | null;
  notifications: { sent: number; failed: number; pending: number };
  uploadedBy: { id: string | null; name: string | null };
}

interface Row {
  rowNumber: number;
  originalRow: number | null;
  email: string | null;
  validationStatus: string;
  processingStatus: string | null;
  categoryName: string | null;
  studentId: string | null;
  issues: { field: string; code: string; severity: string; message: string }[];
}

function bornYearsAgo(years: number): string {
  return `${String(new Date().getUTCFullYear() - years)}-01-01`;
}

describe.skipIf(!url)('School bulk student uploads (PostgreSQL)', () => {
  const orgA = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let email: Pick<MockEmailProvider, 'outbox'>;
  let processor: BulkUploadProcessor;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;
  let mobileSequence = 0;

  const id = (key: string) => ids[key] ?? '';
  const headers = (who: string | null, extra: Record<string, string> = {}) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
    ...extra,
  });
  const get = (who: string | null, path: string) =>
    app.inject({ method: 'GET', url: `${BASE}${path}`, headers: headers(who) });
  const post = (who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method: 'POST',
      url: path.startsWith('/api/') ? path : `${BASE}${path}`,
      headers: headers(who),
      ...(payload === undefined ? {} : { payload }),
    });
  const uploadFile = (
    who: string | null,
    body: Buffer | string,
    fileName: string,
    options: { contentType?: string; parentUploadId?: string } = {},
  ) => {
    const query = new URLSearchParams({ fileName });
    if (options.parentUploadId) query.set('parentUploadId', options.parentUploadId);
    return app.inject({
      method: 'POST',
      url: `${BASE}/?${query.toString()}`,
      headers: headers(who, { 'content-type': options.contentType ?? 'application/octet-stream' }),
      payload: typeof body === 'string' ? Buffer.from(body, 'utf8') : body,
    });
  };
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorOf = (response: InjectResponse) =>
    response.json<{ error: { code: string; details?: { field: string; issue: string }[] } }>()
      .error;

  const nextMobile = () => {
    mobileSequence += 1;
    return `+916${run}${String(mobileSequence).padStart(4, '0')}`;
  };
  const nextEmail = () => {
    sequence += 1;
    return `bulk.student.${run}.${String(sequence)}@example.com`;
  };
  /** One CSV line in template column order. */
  const line = (overrides: Partial<Record<string, string>> = {}) => {
    const values = {
      name: `Bulk Student ${String(sequence + 1)}`,
      dateOfBirth: bornYearsAgo(15),
      grade: '10',
      gender: 'FEMALE',
      parent: 'Parent Name',
      email: nextEmail(),
      mobile: nextMobile(),
      address: '"Pune, Maharashtra"',
      guardianEmail: '',
      guardianMobile: '',
      ...overrides,
    };
    return [
      values.name,
      values.dateOfBirth,
      values.grade,
      values.gender,
      values.parent,
      values.email,
      values.mobile,
      values.address,
      values.guardianEmail,
      values.guardianMobile,
    ].join(',');
  };
  const csv = (...lines: string[]) => [HEADER, ...lines].join('\r\n');

  /** Raw bytes of a download (the shared inject helper decodes bodies as text). */
  function download(who: string, path: string) {
    const { port } = app.server.address() as AddressInfo;
    return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const request = http.get(
          { host: '127.0.0.1', port, path: `${BASE}${path}`, headers: headers(who), agent: false },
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

  async function loadWorkbook(body: Buffer): Promise<ExcelJS.Workbook> {
    const workbook = new ExcelJS.Workbook();
    // exceljs types `load` with an older Buffer type than @types/node now uses.
    await workbook.xlsx.load(body as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    return workbook;
  }

  function sheetRows(sheet: ExcelJS.Worksheet | undefined): string[][] {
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

  async function drain() {
    let guard = 0;
    while ((await processor.runOnce()) && guard < 20) guard += 1;
  }

  const rowsOf = async (who: string, uploadId: string, status?: string) =>
    data<{ items: Row[] }>(
      await get(who, `/${uploadId}/rows?pageSize=100${status ? `&status=${status}` : ''}`),
    ).items;

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null,
  ): Promise<Principal> {
    sequence += 1;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: schoolId,
        email: `bulk.admin.${run}.${String(sequence)}@example.com`,
        mobile: nextMobile(),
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
      tenant: role === ROLES.STUDENT ? null : { organizationId, schoolId },
      expiresAt: new Date(Date.now() + HOUR),
    };
  }

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      BULK_UPLOAD_MAX_ROWS: String(MAX_ROWS),
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    await createTestOrganization(database.db, orgA);
    const school = async (name: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({ organization_id: orgA, name: `${name} ${run}` })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    ids.a1 = await school('Green Hill');
    ids.a2 = await school('Blue Lake');

    const category = async (code: string, minAge: number, maxAge: number, priority: number) =>
      database.db
        .insertInto('student_categories')
        .values({
          organization_id: orgA,
          code: `${code}-${run}`,
          name: `Category ${code}`,
          min_age: minAge,
          max_age: maxAge,
          min_grade: 1,
          max_grade: 12,
          priority,
        })
        .execute();
    await category('JUNIOR', 5, 13, 1);
    await category('SENIOR', 14, 20, 2);

    principals.set('adminA1', await createUser(ROLES.SCHOOL_ADMIN, orgA, id('a1')));
    principals.set('adminA2', await createUser(ROLES.SCHOOL_ADMIN, orgA, id('a2')));
    principals.set('adminNoSchool', await createUser(ROLES.SCHOOL_ADMIN, orgA, null));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN, orgA, null));
    principals.set('student', await createUser(ROLES.STUDENT, orgA, id('a1')));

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
    email = app.deps.integrations.email as unknown as Pick<MockEmailProvider, 'outbox'>;
    processor = new BulkUploadProcessor(app.deps, { housekeepingEveryMs: 3_600_000 });
    await get('adminA1', '/options'); // the server is listening from here on
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access -------------------------------------------------------------------------------------

  it('is for School Admins of a school only, and never takes a school id', async () => {
    expect((await get(null, '/')).statusCode).toBe(401);
    for (const who of ['orgAdmin', 'adminNoSchool', 'student']) {
      expect((await get(who, '/')).statusCode, who).toBe(403);
      expect((await uploadFile(who, csv(line()), 'a.csv')).statusCode, who).toBe(403);
    }
    expect((await get('adminA1', `/?schoolId=${id('a2')}`)).statusCode).toBe(400);
    expect((await get('adminA1', `/options?schoolId=${id('a2')}`)).statusCode).toBe(400);
    const options = data<{ maxRows: number; duplicatePolicy: string; columns: unknown[] }>(
      await get('adminA1', '/options'),
    );
    expect(options).toMatchObject({ maxRows: MAX_ROWS, duplicatePolicy: 'SKIP' });
    expect(options.columns).toHaveLength(10);
  });

  // --- template -----------------------------------------------------------------------------------

  it('serves an XLSX template with instructions, a sample row and dropdowns, and a CSV one', async () => {
    const xlsx = await download('adminA1', '/template');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-disposition']).toContain('student-registration-template.xlsx');
    const workbook = await loadWorkbook(xlsx.body);
    const students = workbook.getWorksheet('Students');
    const rows = sheetRows(students);
    expect(rows[0]?.[0]).toContain('Student Name');
    expect(rows[1]?.[0]).toBe('Rahul Sharma');
    expect(workbook.getWorksheet('Instructions')).toBeDefined();
    const validations = JSON.stringify(
      (students as unknown as { dataValidations: { model: unknown } }).dataValidations.model,
    );
    expect(validations).toContain('MALE');
    expect(validations).toContain('list');

    const text = await download('adminA1', '/template?format=csv');
    expect(text.status).toBe(200);
    const content = text.body.toString('utf8');
    expect(content.startsWith('﻿')).toBe(true);
    expect(content).toContain('Student Name');
    expect((await get('adminA1', '/template?format=pdf')).statusCode).toBe(400);
  });

  // --- file checks --------------------------------------------------------------------------------

  it('rejects unusable files with a clear reason and audits the rejection', async () => {
    const reason = async (response: InjectResponse) => {
      expect(response.statusCode, response.body).toBe(422);
      const error = errorOf(response);
      expect(error.code).toBe('BULK_UPLOAD_INVALID_FILE');
      return error.details ?? [];
    };
    const issue = (details: { field: string; issue: string }[]) =>
      details.find((detail) => detail.field === 'file')?.issue;

    expect(issue(await reason(await uploadFile('adminA1', '', 'empty.csv')))).toBe('EMPTY_FILE');
    expect(issue(await reason(await uploadFile('adminA1', csv(line()), 'list.txt')))).toBe(
      'UNSUPPORTED_FORMAT',
    );
    const template = await download('adminA1', '/template');
    expect(issue(await reason(await uploadFile('adminA1', template.body, 'renamed.csv')))).toBe(
      'EXTENSION_MISMATCH',
    );
    expect(
      issue(await reason(await uploadFile('adminA1', Buffer.from([0xff, 0xfe, 0x00]), 'x.csv'))),
    ).toBe('UNSUPPORTED_FORMAT');
    const missing = await reason(
      await uploadFile('adminA1', 'Student Name,Email\r\nA Student,a@example.com', 'few.csv'),
    );
    expect(issue(missing)).toBe('MISSING_COLUMNS');
    expect(missing.map((detail) => detail.issue)).toContain('Date of Birth');
    expect(issue(await reason(await uploadFile('adminA1', HEADER, 'header-only.csv')))).toBe(
      'NO_ROWS',
    );
    const tooMany = Array.from({ length: MAX_ROWS + 1 }, () => line());
    expect(issue(await reason(await uploadFile('adminA1', csv(...tooMany), 'big.csv')))).toBe(
      'TOO_MANY_ROWS',
    );
    // Not a file body at all.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${BASE}/?fileName=a.csv`,
          headers: headers('adminA1'),
          payload: { rows: [] },
        })
      ).statusCode,
    ).toBe(415);

    expect(
      auditEvents.filter((event) => event.action === 'bulk-uploads.file.rejected').length,
    ).toBeGreaterThanOrEqual(7);
  });

  // --- preview, confirmation, processing, reports, retry -------------------------------------------

  it('validates every row, confirms, registers valid rows in the background and reports the rest', async () => {
    // An existing account whose email and mobile a row reuses.
    const existingEmail = nextEmail();
    const existingMobile = nextMobile();
    const existing = await post('adminA1', STUDENTS, {
      name: 'Existing Student',
      dateOfBirth: bornYearsAgo(12),
      grade: 7,
      gender: 'MALE',
      parentGuardianName: 'Parent Name',
      email: existingEmail,
      mobile: existingMobile,
      address: 'Pune',
    });
    expect(existing.statusCode, existing.body).toBe(201);

    const sharedEmail = nextEmail();
    const raceEmail = nextEmail();
    const file = csv(
      line({ name: 'Valid Senior' }), // row 2
      line({ name: 'Valid Junior', dateOfBirth: bornYearsAgo(10), grade: '5' }), // row 3
      line({ name: 'Bad Date', dateOfBirth: '15/05/2010' }), // row 4
      line({ name: 'Existing Account', email: existingEmail }), // row 5
      line({ name: 'First Claim', email: sharedEmail }), // row 6
      line({ name: 'Second Claim', email: sharedEmail }), // row 7
      line({ name: 'Too Young For Categories', dateOfBirth: bornYearsAgo(4), grade: '1' }), // row 8
      line({ name: 'Raced Later', email: raceEmail }), // row 9
      line({ gender: 'UNKNOWN', grade: '13' }), // row 10
      // The template's sample row, left in by mistake: row 11.
      'Rahul Sharma,2010-05-15,10,MALE,Sunil Sharma,rahul.sharma@example.com,+919876543210,"Pune, Maharashtra",parent@example.com,+919876543211',
      ',,,,,,,,,', // blank lines are skipped
    );
    const preview = data<Upload>(
      await uploadFile('adminA1', `${file}\r\n`, 'class-10.csv', { contentType: 'text/csv' }),
      201,
    );
    expect(preview).toMatchObject({
      status: 'READY',
      fileFormat: 'CSV',
      totalRows: 10,
      validRows: 4,
      invalidRows: 4,
      duplicateRows: 2,
      createdCount: 0,
      allowedActions: ['CONFIRM', 'CANCEL'],
    });
    expect(preview.reference).toMatch(/^BULK-\d+$/);
    expect(preview.uploadedBy.id).toBe(principals.get('adminA1')?.userId);
    ids.upload = preview.id;

    const rows = await rowsOf('adminA1', preview.id);
    const byRow = new Map(rows.map((row) => [row.rowNumber, row]));
    const codes = (rowNumber: number) => byRow.get(rowNumber)?.issues.map((issue) => issue.code);
    expect(byRow.get(2)).toMatchObject({
      validationStatus: 'VALID',
      categoryName: 'Category SENIOR',
    });
    expect(byRow.get(3)).toMatchObject({
      validationStatus: 'VALID',
      categoryName: 'Category JUNIOR',
    });
    expect(byRow.get(4)?.validationStatus).toBe('INVALID');
    expect(byRow.get(4)?.issues[0]).toMatchObject({ field: 'dateOfBirth', severity: 'ERROR' });
    expect(byRow.get(5)?.validationStatus).toBe('DUPLICATE');
    expect(codes(5)).toContain('DUPLICATE_EMAIL');
    expect(byRow.get(6)?.validationStatus).toBe('VALID');
    expect(codes(7)).toContain('DUPLICATE_EMAIL_IN_FILE');
    expect(codes(8)).toContain('CATEGORY_NOT_FOUND');
    expect(
      byRow
        .get(10)
        ?.issues.map((issue) => issue.field)
        .sort(),
    ).toEqual(['gender', 'grade']);
    expect(codes(11)).toContain('SAMPLE_ROW');
    expect((await rowsOf('adminA1', preview.id, 'INVALID')).map((row) => row.rowNumber)).toEqual([
      4, 8, 10, 11,
    ]);

    // Nothing is registered before confirmation.
    const before = await database.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', raceEmail)
      .executeTakeFirst();
    expect(before).toBeUndefined();

    // The validation error report: the original values plus an error column.
    const errors = await download(
      'adminA1',
      `/${preview.id}/report?type=validation-errors&format=csv`,
    );
    expect(errors.status).toBe(200);
    const errorText = errors.body.toString('utf8');
    expect(errorText).toContain('Error Details');
    expect(errorText).toContain('15/05/2010');
    expect(errorText).not.toContain('Valid Senior');

    // The same file again is flagged as a likely mistake.
    const again = data<Upload>(await uploadFile('adminA1', `${file}\r\n`, 'class-10 (1).csv'), 201);
    expect(again.sameFileAs?.id).toBe(preview.id);
    data<Upload>(await post('adminA1', `/${again.id}/cancel`));

    // Meanwhile row 9's email is registered by hand: processing skips it as a duplicate.
    expect(
      (
        await post('adminA1', STUDENTS, {
          name: 'Registered Meanwhile',
          dateOfBirth: bornYearsAgo(15),
          grade: 10,
          gender: 'MALE',
          parentGuardianName: 'Parent Name',
          email: raceEmail,
          mobile: nextMobile(),
          address: 'Pune',
        })
      ).statusCode,
    ).toBe(201);

    expect((await post('adminA1', `/${preview.id}/commit`, {})).statusCode).toBe(400);
    const committed = data<{ upload: Upload; alreadyConfirmed: boolean }>(
      await post('adminA1', `/${preview.id}/commit`, { confirmRegistration: true }),
    );
    expect(committed.alreadyConfirmed).toBe(false);
    expect(committed.upload).toMatchObject({ status: 'QUEUED', pendingCount: 4 });
    const repeat = data<{ upload: Upload; alreadyConfirmed: boolean }>(
      await post('adminA1', `/${preview.id}/commit`, { confirmRegistration: true }),
    );
    expect(repeat.alreadyConfirmed).toBe(true);
    expect((await post('adminA1', `/${preview.id}/cancel`)).statusCode).toBe(409);

    const sentBefore = email.outbox.length;
    await drain();
    const done = data<Upload>(await get('adminA1', `/${preview.id}`));
    expect(done).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      createdCount: 3,
      skippedCount: 3,
      failedCount: 4,
      pendingCount: 0,
      notifications: { sent: 3, failed: 0, pending: 0 },
    });
    expect(done.allowedActions).toContain('RETRY_FAILED');
    expect(done.reports).toEqual(
      expect.arrayContaining(['validation-errors', 'results', 'failed-rows']),
    );
    expect(email.outbox.length - sentBefore).toBe(3);

    const processed = new Map(
      (await rowsOf('adminA1', preview.id)).map((row) => [row.rowNumber, row]),
    );
    expect(processed.get(2)?.processingStatus).toBe('CREATED');
    expect(processed.get(9)).toMatchObject({ processingStatus: 'SKIPPED' });
    expect(processed.get(9)?.issues.map((issue) => issue.code)).toContain('DUPLICATE_EMAIL');
    expect(processed.get(4)?.processingStatus).toBe('FAILED');

    // Created students belong to this school, came from the upload, and await activation.
    const studentId = processed.get(2)?.studentId ?? '';
    const registration = await database.db
      .selectFrom('school_student_registrations')
      .selectAll()
      .where('student_id', '=', studentId)
      .executeTakeFirstOrThrow();
    expect(registration).toMatchObject({
      school_id: id('a1'),
      source: 'BULK_UPLOAD',
      bulk_upload_id: preview.id,
      bulk_upload_row: 2,
      activation_email_status: 'SENT',
    });
    const detail = data<{ activation: string; category: { name: string | null } }>(
      await app.inject({
        method: 'GET',
        url: `${STUDENTS}/${studentId}`,
        headers: headers('adminA1'),
      }),
    );
    expect(detail).toMatchObject({ activation: 'PENDING', category: { name: 'Category SENIOR' } });

    // Running again changes nothing.
    expect(await processor.runOnce()).toBe(false);
    expect(
      await database.db
        .selectFrom('school_student_registrations')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('bulk_upload_id', '=', preview.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ n: '3' });

    // The failed rows, ready to fix: template columns, the original row and the reason.
    const failed = await download('adminA1', `/${preview.id}/report?type=failed-rows&format=xlsx`);
    expect(failed.status).toBe(200);
    const failedSheet = sheetRows((await loadWorkbook(failed.body)).worksheets[0]);
    expect(failedSheet[0]).toEqual(expect.arrayContaining(['Original Row', 'Error Details']));
    expect(failedSheet).toHaveLength(1 + 7);

    // Retry: the failed-rows file with two rows fixed, uploaded against the original job.
    const failedCsv = (
      await download('adminA1', `/${preview.id}/report?type=failed-rows&format=csv`)
    ).body
      .toString('utf8')
      .replace('15/05/2010', bornYearsAgo(14))
      .replace(/,UNKNOWN,/, ',MALE,')
      .replace(/,13,MALE,/, ',9,MALE,');
    const retry = data<Upload>(
      await uploadFile('adminA1', failedCsv, 'class-10-fixed.csv', {
        parentUploadId: preview.id,
      }),
      201,
    );
    expect(retry.parent?.id).toBe(preview.id);
    expect(retry.parentFailedRows).toBe(7);
    const retryRows = await rowsOf('adminA1', retry.id);
    expect(retryRows.every((row) => row.originalRow !== null)).toBe(true);
    const fixedDate = retryRows.find((row) => row.originalRow === 4);
    expect(fixedDate?.validationStatus).toBe('VALID');
    // A row whose student now exists is a duplicate, never registered twice.
    expect(retryRows.find((row) => row.originalRow === 9)?.validationStatus).toBe('DUPLICATE');
    // Row 7 shared row 6's email; row 6 is registered now, so row 7 stays a duplicate.
    expect(retryRows.find((row) => row.originalRow === 7)?.validationStatus).toBe('DUPLICATE');
    expect(retryRows.find((row) => row.originalRow === 10)?.validationStatus).toBe('VALID');

    data(await post('adminA1', `/${retry.id}/commit`, { confirmRegistration: true }));
    await drain();
    const retried = data<Upload>(await get('adminA1', `/${retry.id}`));
    expect(retried).toMatchObject({ createdCount: 2, skippedCount: 3, failedCount: 2 });
    expect(data<Upload>(await get('adminA1', `/${preview.id}`)).retries.map((r) => r.id)).toEqual([
      retry.id,
    ]);
    expect(
      (await rowsOf('adminA1', retry.id)).find((row) => row.originalRow === 4)?.processingStatus,
    ).toBe('CREATED');

    const actions = auditEvents.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'bulk-uploads.file.uploaded',
        'bulk-uploads.upload.confirmed',
        'bulk-uploads.processing.completed',
        'bulk-uploads.report.downloaded',
        'school-students.student.registered',
      ]),
    );
  });

  it('reads an XLSX file filled in from the template', async () => {
    const template = await loadWorkbook((await download('adminA1', '/template')).body);
    const sheet = template.getWorksheet('Students');
    if (!sheet) throw new Error('no Students sheet');
    sheet.spliceRows(2, 1); // the sample row
    const values = [
      'Excel Student',
      bornYearsAgo(16),
      11,
      'MALE',
      'Parent Name',
      nextEmail(),
      nextMobile(),
      'Mumbai',
    ];
    sheet.addRow(values);
    sheet.getCell('K1').value = 'Roll Number';
    const body = Buffer.from(await template.xlsx.writeBuffer());
    const upload = data<Upload>(await uploadFile('adminA1', body, 'excel.xlsx'), 201);
    expect(upload).toMatchObject({ fileFormat: 'XLSX', totalRows: 1, validRows: 1 });
    expect(upload.ignoredColumns).toEqual(['Roll Number']);
  });

  // --- history, isolation, cancellation, expiry ----------------------------------------------------

  it('lists the school’s history with filters and hides other schools’ uploads', async () => {
    const upload = data<Upload>(await get('adminA1', `/${id('upload')}`));
    const page = data<{ items: Upload[]; page: { total: number } }>(await get('adminA1', '/'));
    expect(page.items.length).toBeGreaterThanOrEqual(4);
    expect(page.items.map((item) => item.id)).toContain(upload.id);

    const byReference = data<{ items: Upload[] }>(
      await get('adminA1', `/?q=${upload.reference}`),
    ).items;
    expect(byReference.map((item) => item.id)).toEqual([upload.id]);
    const byName = data<{ items: Upload[] }>(await get('adminA1', '/?q=fixed')).items;
    expect(byName.every((item) => item.fileName.includes('fixed'))).toBe(true);
    const cancelled = data<{ items: Upload[] }>(await get('adminA1', '/?status=CANCELLED')).items;
    expect(cancelled.length).toBeGreaterThan(0);
    expect(cancelled.every((item) => item.status === 'CANCELLED')).toBe(true);
    const today = new Date().toISOString().slice(0, 10);
    expect(
      data<{ items: Upload[] }>(await get('adminA1', `/?from=${today}&to=${today}`)).items.length,
    ).toBe(page.items.length);
    expect((await get('adminA1', '/?from=2026-02-02&to=2026-01-01')).statusCode).toBe(400);

    // School A2's admin sees none of it.
    expect(data<{ items: Upload[] }>(await get('adminA2', '/')).items).toEqual([]);
    for (const path of [
      `/${upload.id}`,
      `/${upload.id}/rows`,
      `/${upload.id}/report?type=results`,
    ]) {
      expect((await get('adminA2', path)).statusCode, path).toBe(404);
    }
    expect(
      (await post('adminA2', `/${upload.id}/commit`, { confirmRegistration: true })).statusCode,
    ).toBe(404);
    expect(
      (await uploadFile('adminA2', csv(line()), 'retry.csv', { parentUploadId: upload.id }))
        .statusCode,
    ).toBe(404);
  });

  it('cancels a preview and expires one never confirmed', async () => {
    const cancelled = data<Upload>(await uploadFile('adminA1', csv(line()), 'cancel.csv'), 201);
    expect(data<Upload>(await post('adminA1', `/${cancelled.id}/cancel`)).status).toBe('CANCELLED');
    const late = await post('adminA1', `/${cancelled.id}/commit`, { confirmRegistration: true });
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).code).toBe('BULK_UPLOAD_STATE');
    // A retry needs a processed parent.
    expect(
      (await uploadFile('adminA1', csv(line()), 'r.csv', { parentUploadId: cancelled.id }))
        .statusCode,
    ).toBe(409);

    const stale = data<Upload>(await uploadFile('adminA1', csv(line()), 'stale.csv'), 201);
    await database.db
      .updateTable('bulk_student_uploads')
      .set({
        created_at: new Date(Date.now() - 100 * HOUR),
        validated_at: new Date(Date.now() - 100 * HOUR),
      })
      .where('id', '=', stale.id)
      .execute();
    await processor.housekeeping(true);
    expect(data<Upload>(await get('adminA1', `/${stale.id}`)).status).toBe('EXPIRED');
    expect(
      (await post('adminA1', `/${stale.id}/commit`, { confirmRegistration: true })).statusCode,
    ).toBe(409);
  });
});

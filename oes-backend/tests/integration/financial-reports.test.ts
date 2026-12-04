import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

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
import { FinancialReportExportsService } from '../../src/modules/financial-reports/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Financial reports (ADR 0018) against PostgreSQL. Set TEST_DATABASE_URL.
 *
 * Organization A, November 2026 (Asia/Kolkata), registration fees in INR:
 *
 * | payment | school | status             | amount | date               | refunds              |
 * | ------- | ------ | ------------------ | ------ | ------------------ | -------------------- |
 * | p1      | A1     | SUCCEEDED          | 1000   | paid 11-05 (upi)   |                      |
 * | p2      | A1     | PARTIALLY_REFUNDED | 1000   | paid 11-06 (card)  | 200 on 11-20         |
 * | p3      | A2     | REFUNDED           | 1000   | paid 11-07 (upi)   | 1000 on 12-02 (Dec)  |
 * | p4      | A2     | PENDING            | 500    | created 11-08      |                      |
 * | p5      | A2     | FAILED             | 400    | created 11-09      |                      |
 * | p6      | none   | SUCCEEDED          | 300    | paid 11-11 (upi)   |                      |
 *
 * p1's student is named `=HYPERLINK("http://evil")` (formula injection). Organization B has a
 * payment that must never appear.
 *
 * Revenue rules: gross 3300 (4 collected), refunds dated in November 200, net 3100, pending 500,
 * failed 400. Transaction report totals: 6 rows, amount 4200, paid 3300, refunded (to date) 1200,
 * net 2100.
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/organization-admin/financial-reports';
const REVENUE = '/api/v1/organization-admin/revenue';
const NOV = { from: '2026-11-01', to: '2026-11-30' };
const NOV_QUERY = 'from=2026-11-01&to=2026-11-30';
const HOUR = 3_600_000;
const EVIL_NAME = '=HYPERLINK("http://evil")';

interface Envelope<T> {
  data: T;
}

interface ExportDto {
  id: string;
  reference: string;
  reportType: string;
  format: string;
  status: string;
  progress: number;
  fileName: string | null;
  rowCount: number | null;
  error: { code: string; message: string } | null;
  downloadAvailable: boolean;
  canRetry: boolean;
  retryCount: number;
  requestedBy: { id: string | null; name: string | null };
  period: { from: string; to: string };
}

interface Totals {
  count: number;
  amount: string;
  paidAmount: string;
  refundedAmount: string;
  netAmount: string;
}

interface SummaryRow {
  school: { id: string; code: string; name: string } | null;
  paymentCount: number;
  totalAmount: string;
  gross: string;
  refunds: string;
  net: string;
  pendingAmount: string;
  failedAmount: string;
}

const ist = (local: string) => new Date(`${local}+05:30`);

describe.skipIf(!url)('Financial reports API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let exportsJob: FinancialReportExportsService;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';
  const headers = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const get = (who: string | null, path: string) =>
    app.inject({
      method: 'GET',
      url: path.startsWith('/api/') ? path : `${BASE}${path}`,
      headers: headers(who),
    });
  const post = (who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method: 'POST',
      url: `${BASE}${path}`,
      headers: headers(who),
      ...(payload === undefined ? {} : { payload }),
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

  /** Raw bytes of a download (the shared inject helper decodes bodies as text). */
  function download(who: string, exportId: string) {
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
    while ((await exportsJob.runOnce()) && guard < 20) guard += 1;
  }

  async function exportFile(body: Record<string, unknown>) {
    const created = data<ExportDto>(
      await post('orgAdminA', '/exports', { confirmed: true, ...body }),
      202,
    );
    await drain();
    const done = data<ExportDto>(await get('orgAdminA', `/exports/${created.id}`));
    expect(done.status, JSON.stringify(done.error)).toBe('COMPLETED');
    const file = await download('orgAdminA', created.id);
    expect(file.status).toBe(200);
    return { done, file };
  }

  async function sheet(body: Buffer) {
    const workbook = new ExcelJS.Workbook();
    // exceljs types `load` with an older Buffer type than @types/node now uses.
    await workbook.xlsx.load(body as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const worksheet = workbook.getWorksheet('Report');
    if (!worksheet) throw new Error('no Report sheet');
    return worksheet;
  }

  async function createUser(
    role: Role,
    organizationId: string,
    schoolId: string | null = null,
    name?: string,
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.SCHOOL_ADMIN || role === ROLES.STUDENT ? schoolId : null,
        email: `finreports.${run}.${n}@example.com`,
        mobile: `+914${run}${n}`,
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
          school_name_other: schoolId ? null : 'Typed School',
          full_name: name ?? `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: 9,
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

  async function payment(options: {
    organizationId: string;
    schoolId: string | null;
    studentId: string;
    status: string;
    amount: string;
    at: Date;
    refunded?: string;
  }): Promise<string> {
    const paid = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(options.status);
    const { rows } = await sql<{ id: string }>`
      insert into payments
        (organization_id, school_id, student_id, purpose, amount, currency, amount_refunded,
         status, provider, idempotency_key, paid_at, created_at)
      values (${options.organizationId}, ${options.schoolId}, ${options.studentId},
        'REGISTRATION_FEE', ${options.amount}, 'INR', ${options.refunded ?? '0'},
        ${options.status}, 'mock', ${randomUUID()}, ${paid ? options.at : null},
        ${paid ? new Date(options.at.getTime() - HOUR) : options.at})
      returning id
    `.execute(database.db);
    return rows[0]?.id ?? '';
  }

  async function transaction(
    paymentId: string,
    type: 'CHARGE' | 'REFUND',
    status: 'PENDING' | 'SUCCEEDED' | 'FAILED',
    amount: string,
    at: Date,
    method: string | null,
  ) {
    await sql`
      insert into payment_transactions
        (payment_id, type, status, amount, currency, provider, provider_transaction_id, method,
         occurred_at)
      values (${paymentId}, ${type}, ${status}, ${amount}, 'INR', 'mock',
        ${`txn_${randomUUID()}`}, ${method}, ${at})
    `.execute(database.db);
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();

    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);
    const school = async (organizationId: string, name: string) =>
      (
        await database.db
          .insertInto('schools')
          .values({ organization_id: organizationId, name: `${name} ${run}` })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    ids.a1 = await school(orgA, 'Alpha');
    ids.a2 = await school(orgA, 'Beta');
    ids.b1 = await school(orgB, 'Other');

    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set('orgAdminA2', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set('orgAdminB', await createUser(ROLES.ORGANIZATION_ADMIN, orgB));
    principals.set('portalAdmin', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set('schoolAdmin', await createUser(ROLES.SCHOOL_ADMIN, orgA, id('a1')));

    const student = async (schoolId: string | null, org = orgA, name?: string) =>
      (await createUser(ROLES.STUDENT, org, schoolId, name)).userId;

    const p1 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: await student(id('a1'), orgA, EVIL_NAME),
      status: 'SUCCEEDED',
      amount: '1000',
      at: ist('2026-11-05T10:00:00'),
    });
    await transaction(p1, 'CHARGE', 'SUCCEEDED', '1000', ist('2026-11-05T10:00:00'), 'upi');
    const p2 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: await student(id('a1')),
      status: 'PARTIALLY_REFUNDED',
      amount: '1000',
      refunded: '200',
      at: ist('2026-11-06T10:00:00'),
    });
    await transaction(p2, 'CHARGE', 'SUCCEEDED', '1000', ist('2026-11-06T10:00:00'), 'card');
    await transaction(p2, 'REFUND', 'SUCCEEDED', '200', ist('2026-11-20T10:00:00'), 'card');
    const p3 = await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: await student(id('a2')),
      status: 'REFUNDED',
      amount: '1000',
      refunded: '1000',
      at: ist('2026-11-07T10:00:00'),
    });
    await transaction(p3, 'CHARGE', 'SUCCEEDED', '1000', ist('2026-11-07T10:00:00'), 'upi');
    await transaction(p3, 'REFUND', 'SUCCEEDED', '1000', ist('2026-12-02T10:00:00'), 'upi');
    await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: await student(id('a2')),
      status: 'PENDING',
      amount: '500',
      at: ist('2026-11-08T10:00:00'),
    });
    await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: await student(id('a2')),
      status: 'FAILED',
      amount: '400',
      at: ist('2026-11-09T10:00:00'),
    });
    const p6 = await payment({
      organizationId: orgA,
      schoolId: null,
      studentId: await student(null),
      status: 'SUCCEEDED',
      amount: '300',
      at: ist('2026-11-11T10:00:00'),
    });
    await transaction(p6, 'CHARGE', 'SUCCEEDED', '300', ist('2026-11-11T10:00:00'), 'upi');
    await payment({
      organizationId: orgB,
      schoolId: id('b1'),
      studentId: await student(id('b1'), orgB),
      status: 'SUCCEEDED',
      amount: '999',
      at: ist('2026-11-10T10:00:00'),
    });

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
    exportsJob = new FinancialReportExportsService({
      db: app.deps.db,
      storage: app.deps.integrations.storage,
      audit: app.deps.audit,
      logger: pino({ level: 'silent' }),
      timeZone: app.deps.config.publicSite.timeZone,
    });
    await get('orgAdminA', '/options'); // the server is listening from here on
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access -------------------------------------------------------------------------------

  it('is for Organization Admins only and never takes an organization id', async () => {
    expect((await get(null, '/options')).statusCode).toBe(401);
    for (const who of ['portalAdmin', 'schoolAdmin']) {
      for (const path of [
        '/options',
        `/transactions?${NOV_QUERY}`,
        '/school-summary',
        '/exports',
      ]) {
        expect((await get(who, path)).statusCode, `${who} ${path}`).toBe(403);
      }
      const created = await post(who, '/exports', {
        reportType: 'TRANSACTIONS',
        format: 'CSV',
        confirmed: true,
      });
      expect(created.statusCode, who).toBe(403);
    }
    expect((await get('orgAdminA', `/transactions?organizationId=${orgB}`)).statusCode).toBe(400);
  });

  it('describes report types, unavailable columns, formats and retention', async () => {
    const options = data<{
      reportTypes: {
        type: string;
        columns: { key: string; available: boolean; reason?: string }[];
      }[];
      formats: { format: string; maxRows: number }[];
      retentionDays: number;
      scheduling: { available: boolean };
      filters: { examCycle: { available: boolean } };
      schools: { id: string; code: string }[];
    }>(await get('orgAdminA', '/options'));
    expect(options.formats.map((item) => item.format)).toEqual(['XLSX', 'CSV', 'PDF']);
    const transactions = options.reportTypes.find((item) => item.type === 'TRANSACTIONS');
    expect(transactions?.columns.find((column) => column.key === 'tax')).toMatchObject({
      available: false,
      reason: 'NO_TAX_DATA',
    });
    const summary = options.reportTypes.find((item) => item.type === 'SCHOOL_PAYMENT_SUMMARY');
    expect(summary?.columns.find((column) => column.key === 'invoiceNumber')).toMatchObject({
      available: false,
      reason: 'NO_INVOICE_DATA',
    });
    expect(options.scheduling.available).toBe(false);
    expect(options.filters.examCycle.available).toBe(false);
    expect(options.schools.map((item) => item.id).sort()).toEqual([id('a1'), id('a2')].sort());
    expect(options.retentionDays).toBe(7);
  });

  // --- previews -----------------------------------------------------------------------------

  it('previews transactions with totals that agree with the revenue dashboard', async () => {
    const preview = data<{
      items: { paymentId: string; student: { name: string }; tax: unknown; status: string }[];
      page: { totalItems: number; totalPages: number };
      totals: Totals;
      columns: { key: string; available: boolean }[];
    }>(await get('orgAdminA', `/transactions?${NOV_QUERY}&pageSize=2`));
    expect(preview.items).toHaveLength(2);
    expect(preview.page).toMatchObject({ totalItems: 6, totalPages: 3 });
    expect(preview.totals).toEqual({
      count: 6,
      amount: '4200.00',
      paidAmount: '3300.00',
      refundedAmount: '1200.00',
      netAmount: '2100.00',
    });
    expect(preview.items.every((item) => item.tax === null)).toBe(true);

    const revenue = data<{ gross: string; refunds: string; net: string }>(
      await get('orgAdminA', `${REVENUE}/summary?${NOV_QUERY}`),
    );
    expect(revenue.gross).toBe(preview.totals.paidAmount);

    const byAmount = data<{ items: { status: string }[] }>(
      await get('orgAdminA', `/transactions?${NOV_QUERY}&sort=-amount,status&status=SUCCEEDED`),
    );
    expect(byAmount.items.map((item) => item.status)).toEqual(['SUCCEEDED', 'SUCCEEDED']);

    const school = data<{ totals: Totals }>(
      await get('orgAdminA', `/transactions?${NOV_QUERY}&schoolId=${id('a2')}`),
    );
    expect(school.totals).toMatchObject({ count: 3, amount: '1900.00', paidAmount: '1000.00' });

    const audited = auditEvents.filter(
      (event) => event.action === 'financial-reports.transactions.previewed',
    );
    expect(audited.length).toBeGreaterThan(0);
  });

  it('summarises payments by school, labelled as not invoices', async () => {
    const summary = data<{
      invoices: { available: boolean; reason: string };
      items: SummaryRow[];
      totals: { gross: string; refunds: string; net: string; pendingAmount: string };
    }>(await get('orgAdminA', `/school-summary?${NOV_QUERY}`));
    expect(summary.invoices).toMatchObject({ available: false, reason: 'NO_INVOICE_DATA' });
    const byName = new Map(summary.items.map((item) => [item.school?.id ?? 'none', item]));
    expect(byName.get(id('a1'))).toMatchObject({
      gross: '2000.00',
      refunds: '200.00',
      net: '1800.00',
    });
    expect(byName.get(id('a2'))).toMatchObject({
      gross: '1000.00',
      refunds: '0.00',
      pendingAmount: '500.00',
      failedAmount: '400.00',
      paymentCount: 3,
      totalAmount: '1900.00',
    });
    expect(byName.get('none')).toMatchObject({ gross: '300.00' });

    const revenue = data<{ gross: string; refunds: string; net: string }>(
      await get('orgAdminA', `${REVENUE}/summary?${NOV_QUERY}`),
    );
    expect(summary.totals).toMatchObject({
      gross: revenue.gross,
      refunds: revenue.refunds,
      net: revenue.net,
      pendingAmount: '500.00',
    });
    expect(revenue).toMatchObject({ gross: '3300.00', refunds: '200.00', net: '3100.00' });

    const sorted = data<{ items: SummaryRow[] }>(
      await get('orgAdminA', `/school-summary?${NOV_QUERY}&sort=-gross`),
    );
    expect(sorted.items[0]?.school?.id).toBe(id('a1'));
  });

  it('rejects invalid filters', async () => {
    const bad = [
      `/transactions?from=2026-11-30&to=2026-11-01`,
      `/transactions?from=2026-11-01`,
      `/transactions?schoolId=${id('b1')}`,
      `/transactions?status=PAID`,
      `/transactions?sort=password`,
      `/school-summary?status=FAILED`,
      `/school-summary?examCycleId=${randomUUID()}`,
    ];
    for (const path of bad) {
      expect((await get('orgAdminA', path)).statusCode, path).toBe(400);
    }
    const body = { reportType: 'TRANSACTIONS', format: 'CSV', filters: NOV };
    expect((await post('orgAdminA', '/exports', body)).statusCode).toBe(400); // not confirmed
    expect(
      (await post('orgAdminA', '/exports', { ...body, confirmed: true, format: 'DOCX' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await post('orgAdminA', '/exports', {
          ...body,
          confirmed: true,
          filters: { ...NOV, schoolId: id('b1') },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post('orgAdminA', '/exports', {
          reportType: 'SCHOOL_PAYMENT_SUMMARY',
          format: 'CSV',
          confirmed: true,
          filters: { ...NOV, status: 'FAILED' },
        })
      ).statusCode,
    ).toBe(400);
  });

  // --- exports ------------------------------------------------------------------------------

  it('exports the same transactions and totals as CSV, XLSX and PDF', async () => {
    const body = { reportType: 'TRANSACTIONS', filters: NOV, sort: 'transactionDate' };

    const csv = await exportFile({ ...body, format: 'CSV' });
    expect(csv.done).toMatchObject({ rowCount: 6, progress: 100, downloadAvailable: true });
    expect(csv.done.fileName).toBe(
      `financial-transactions-2026-11-01_2026-11-30-${csv.done.reference}.csv`,
    );
    expect(csv.file.headers['content-disposition']).toContain(csv.done.fileName);
    expect(csv.file.headers['cache-control']).toBe('no-store');
    const text = csv.file.body.toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('Transaction ID,Gateway transaction ID,Student ID');
    // Formula injection: the name is written as text a spreadsheet will not run.
    expect(text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(text).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(text).toContain('Total (6 transactions)');
    expect(text).toMatch(/4200\.00,,3300\.00,1200\.00,2100\.00/);
    expect(text).toContain('Note,"Tax amount: not recorded.');

    const xlsx = await exportFile({ ...body, format: 'XLSX' });
    const worksheet = await sheet(xlsx.file.body);
    let totals: ExcelJS.Row | undefined;
    let evil: ExcelJS.Cell | undefined;
    worksheet.eachRow((row) => {
      const first = row.getCell(1).value;
      if (typeof first === 'string' && first.startsWith('Total (')) totals = row;
      row.eachCell((cell) => {
        if (cell.value === EVIL_NAME) evil = cell;
      });
    });
    expect(totals?.getCell(12).value).toBe(4200);
    expect(totals?.getCell(14).value).toBe(3300);
    expect(totals?.getCell(15).value).toBe(1200);
    expect(totals?.getCell(16).value).toBe(2100);
    expect(evil?.type).toBe(ExcelJS.ValueType.String);

    const pdf = await exportFile({ ...body, format: 'PDF' });
    expect(pdf.file.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.file.body.byteLength).toBeGreaterThan(1500);
    expect(pdf.file.headers['content-type']).toContain('application/pdf');

    const actions = auditEvents.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'financial-reports.export.requested',
        'financial-reports.export.completed',
        'financial-reports.export.downloaded',
      ]),
    );
  });

  it('exports the school-wise payment summary with a totals row', async () => {
    const { done, file } = await exportFile({
      reportType: 'SCHOOL_PAYMENT_SUMMARY',
      format: 'XLSX',
      filters: NOV,
    });
    expect(done.rowCount).toBe(3);
    const worksheet = await sheet(file.body);
    const rows: (string | number)[][] = [];
    worksheet.eachRow((row) => {
      rows.push(
        (Array.isArray(row.values) ? row.values.slice(1) : []).map((value) =>
          typeof value === 'string' || typeof value === 'number' ? value : '',
        ),
      );
    });
    const header = rows.find((row) => row[0] === 'School ID');
    expect(header).toEqual(expect.arrayContaining(['Invoice number', 'Outstanding amount']));
    const total = rows.find((row) => row[0] === 'Total');
    expect(total?.slice(6, 9)).toEqual([3300, 200, 3100]);
    expect(rows.some((row) => String(row[0]).includes('not an invoice report'))).toBe(true);

    const csv = await exportFile({
      reportType: 'SCHOOL_PAYMENT_SUMMARY',
      format: 'CSV',
      filters: NOV,
    });
    expect(csv.file.body.toString('utf8')).toMatch(
      /Total,,INR,6,4200\.00,4,3300\.00,200\.00,3100\.00/,
    );
  });

  it('returns the same job for a repeated submission and refuses early downloads', async () => {
    const requestId = randomUUID();
    const body = {
      reportType: 'TRANSACTIONS',
      format: 'CSV',
      filters: { ...NOV, schoolId: id('a1') },
      confirmed: true,
      requestId,
    };
    const first = data<ExportDto>(await post('orgAdminA', '/exports', body), 202);
    expect(first).toMatchObject({ status: 'QUEUED', progress: 0 });
    expect(first.reference).toMatch(/^FR-\d+$/);
    const again = data<ExportDto>(await post('orgAdminA', '/exports', body));
    expect(again.id).toBe(first.id);
    // Same request without a requestId while the first is still queued: the same job too.
    const { requestId: _unused, ...withoutId } = body;
    expect(data<ExportDto>(await post('orgAdminA', '/exports', withoutId)).id).toBe(first.id);
    // Another admin's identical request is their own job.
    const other = data<ExportDto>(await post('orgAdminA2', '/exports', withoutId), 202);
    expect(other.id).not.toBe(first.id);

    const early = await download('orgAdminA', first.id);
    expect(early.status).toBe(409);
    expect(JSON.parse(early.body.toString('utf8'))).toMatchObject({
      error: { code: 'EXPORT_NOT_READY' },
    });
    await drain();
    expect((await download('orgAdminA', first.id)).status).toBe(200);
  });

  it('marks a job FAILED after repeated errors and retries it on request', async () => {
    const storage = app.deps.integrations.storage;
    const original = storage.putObject.bind(storage);
    storage.putObject = () => Promise.reject(new Error('storage down'));
    let created: ExportDto;
    try {
      created = data<ExportDto>(
        await post('orgAdminA', '/exports', {
          reportType: 'TRANSACTIONS',
          format: 'XLSX',
          filters: NOV,
          confirmed: true,
        }),
        202,
      );
      await drain();
    } finally {
      storage.putObject = original;
    }
    const failed = data<ExportDto>(await get('orgAdminA', `/exports/${created.id}`));
    expect(failed).toMatchObject({
      status: 'FAILED',
      canRetry: true,
      downloadAvailable: false,
      error: { code: 'GENERATION_FAILED' },
    });
    const refused = await download('orgAdminA', created.id);
    expect(refused.status).toBe(409);

    const retried = data<ExportDto>(await post('orgAdminA', `/exports/${created.id}/retry`), 202);
    expect(retried).toMatchObject({ id: created.id, status: 'QUEUED', retryCount: 1, error: null });
    await drain();
    expect(data<ExportDto>(await get('orgAdminA', `/exports/${created.id}`)).status).toBe(
      'COMPLETED',
    );
    expect((await post('orgAdminA', `/exports/${created.id}/retry`)).statusCode).toBe(409);
    expect(auditEvents.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'financial-reports.export.failed',
        'financial-reports.export.retried',
      ]),
    );
  });

  it('expires files after the retention period', async () => {
    const { done } = await exportFile({
      reportType: 'SCHOOL_PAYMENT_SUMMARY',
      format: 'PDF',
      filters: NOV,
    });
    const before = await database.db
      .selectFrom('financial_report_exports')
      .select('storage_key')
      .where('id', '=', done.id)
      .executeTakeFirstOrThrow();
    await database.db
      .updateTable('financial_report_exports')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', done.id)
      .execute();
    expect(data<ExportDto>(await get('orgAdminA', `/exports/${done.id}`))).toMatchObject({
      status: 'EXPIRED',
      downloadAvailable: false,
    });
    const gone = await download('orgAdminA', done.id);
    expect(gone.status).toBe(410);
    expect(JSON.parse(gone.body.toString('utf8'))).toMatchObject({
      error: { code: 'EXPORT_EXPIRED' },
    });

    await drain(); // nothing queued: purges the file
    const after = await database.db
      .selectFrom('financial_report_exports')
      .select(['status', 'storage_key', 'file_purged_at'])
      .where('id', '=', done.id)
      .executeTakeFirstOrThrow();
    expect(after).toMatchObject({ status: 'EXPIRED', storage_key: null });
    expect(after.file_purged_at).not.toBeNull();
    expect(await app.deps.integrations.storage.getObject(before.storage_key ?? '')).toBeNull();
  });

  it('keeps every organization’s exports to itself', async () => {
    const list = data<ExportDto[]>(await get('orgAdminA', '/exports'));
    expect(list.length).toBeGreaterThan(3);
    // Visible to every Organization Admin of the organization, with the requester named.
    const shared = data<ExportDto[]>(await get('orgAdminA2', '/exports'));
    expect(shared.map((item) => item.id)).toEqual(list.map((item) => item.id));
    expect(list[0]?.requestedBy.name).toContain('@example.com');

    expect(data<ExportDto[]>(await get('orgAdminB', '/exports'))).toEqual([]);
    const target = list.find((item) => item.status === 'COMPLETED');
    if (!target) throw new Error('no completed export');
    expect((await get('orgAdminB', `/exports/${target.id}`)).statusCode).toBe(404);
    expect((await download('orgAdminB', target.id)).status).toBe(404);
    expect((await post('orgAdminB', `/exports/${target.id}/retry`)).statusCode).toBe(404);
    expect((await download('schoolAdmin', target.id)).status).toBe(403);
    expect(errorCode(await get('orgAdminB', `/exports/${target.id}`))).toBe('NOT_FOUND');

    // Organization B sees only its own payments.
    const otherOrg = data<{ totals: Totals }>(await get('orgAdminB', `/transactions?${NOV_QUERY}`));
    expect(otherOrg.totals).toMatchObject({ count: 1, amount: '999.00' });
  });
});

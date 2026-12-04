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
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Organization Admin revenue dashboard (ADR 0016) against PostgreSQL. Set TEST_DATABASE_URL.
 *
 * Organization A, November 2026 (Asia/Kolkata), registration fees in INR:
 *
 * | payment | school/category | status             | amount | paid / created      | method | refunds                 |
 * | ------- | --------------- | ------------------ | ------ | ------------------- | ------ | ----------------------- |
 * | s1      | A1 / CAT1       | SUCCEEDED          | 1000   | paid 11-05          | upi    |                         |
 * | s2      | A1 / CAT2       | PARTIALLY_REFUNDED | 1000   | paid 11-06          | card   | 200 on 11-20            |
 * | s3      | A2 / CAT1       | REFUNDED           | 1000   | paid 11-07          | upi    | 1000 on 12-02 (December) |
 * | s4      | A2 / none       | PARTIALLY_REFUNDED | 500    | paid 10-25 (October) | card  | 100 on 11-10            |
 * | s5      | A1 / CAT2       | PENDING            | 1000   | created 11-08       | upi (pending) |                  |
 * | s6      | A1 / CAT2       | CREATED            | 1000   | created 11-09       | none   |                         |
 * | s7      | A2 / CAT2       | FAILED             | 1000   | created 11-11       | card (failed) |                  |
 * | s8      | A2 / CAT2       | CANCELLED          | 1000   | created 11-12       | none   |                         |
 * | s9      | A1 / CAT1       | PARTIALLY_REFUNDED | 1000   | paid 11-16          | upi    | 50 refunded, no record  |
 * | s12     | A1 / CAT1       | SUCCEEDED          | 700    | paid 11-30 23:30 IST | upi   |                         |
 *
 * Plus: an EXAM_FEE of 300 (s1, paid 11-15), a USD payment, a payment paid 10-31 23:30 IST, and
 * organization B's payments, none of which may appear in the default (INR registration fee) view.
 *
 * Expected November: gross 4700 (5 collected), refunds 300 (2), net 4400, pending 2000 (2),
 * failed 2000 (2), undated refunds 50 (1).
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/organization-admin/revenue';
const NOV = 'from=2026-11-01&to=2026-11-30';
const HOUR = 3_600_000;

interface Envelope<T> {
  data: T;
}

interface Breakdown {
  gross: string;
  collectedCount: number;
  refunds: string;
  refundCount: number;
  net: string;
  pendingAmount: string;
  pendingCount: number;
  failedAmount: string;
  failedCount: number;
}

/** A timestamp from an Asia/Kolkata wall-clock time (UTC+05:30). */
const ist = (local: string) => new Date(`${local}+05:30`);

describe.skipIf(!url)('Organization revenue dashboard API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const ids: Record<string, string> = {};
  let database: DatabaseHandle;
  let app: TestApp;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;

  const id = (key: string) => ids[key] ?? '';

  async function createUser(
    role: Role,
    organizationId: string,
    options: { schoolId?: string | null; categoryId?: string | null } = {},
  ): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const schoolId = options.schoolId ?? null;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: role === ROLES.SCHOOL_ADMIN || role === ROLES.STUDENT ? schoolId : null,
        email: `revenue.${run}.${n}@example.com`,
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
    if (role === ROLES.STUDENT) {
      const categoryId = options.categoryId ?? null;
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: organizationId,
          school_id: schoolId,
          school_name_other: null,
          full_name: `Student ${n}`,
          date_of_birth: '2011-05-01',
          age_at_registration: 15,
          grade: 9,
          gender: 'PREFER_NOT_TO_SAY',
          parent_guardian_name: 'Guardian',
          address: 'Test address',
          category_id: categoryId,
          category_status: categoryId ? 'ASSIGNED' : 'PENDING_REVIEW',
          category_review_reason: categoryId ? null : 'NO_MATCHING_CATEGORY',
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
    currency?: string;
    examRegistrationId?: string;
  }): Promise<string> {
    const paid = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(options.status);
    const { rows } = await sql<{ id: string }>`
      insert into payments
        (organization_id, school_id, student_id, purpose, exam_registration_id, amount, currency,
         amount_refunded, status, provider, idempotency_key, paid_at, created_at)
      values (${options.organizationId}, ${options.schoolId}, ${options.studentId},
        ${options.examRegistrationId ? 'EXAM_FEE' : 'REGISTRATION_FEE'},
        ${options.examRegistrationId ?? null}, ${options.amount}, ${options.currency ?? 'INR'},
        ${options.refunded ?? '0'}, ${options.status}, 'mock', ${randomUUID()},
        ${paid ? options.at : null}, ${paid ? new Date(options.at.getTime() - HOUR) : options.at})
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
    currency = 'INR',
  ) {
    await sql`
      insert into payment_transactions
        (payment_id, type, status, amount, currency, provider, provider_transaction_id, method,
         occurred_at)
      values (${paymentId}, ${type}, ${status}, ${amount}, ${currency}, 'mock',
        ${`txn_${randomUUID()}`}, ${method}, ${at})
    `.execute(database.db);
  }

  const get = (who: string | null, path: string) =>
    app.inject({
      method: 'GET',
      url: `${BASE}${path}`,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse) => {
    expect(response.statusCode, response.body).toBe(200);
    return response.json<Envelope<T>>().data;
  };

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
    const category = async (organizationId: string, code: string, priority: number) =>
      (
        await database.db
          .insertInto('student_categories')
          .values({
            organization_id: organizationId,
            code: `${code}-${run}`,
            name: `Category ${code}`,
            min_age: 5,
            max_age: 18,
            min_grade: 1,
            max_grade: 12,
            priority,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    ids.cat1 = await category(orgA, 'CAT1', 1);
    ids.cat2 = await category(orgA, 'CAT2', 2);
    ids.catB = await category(orgB, 'CATB', 1);

    principals.set('orgAdminA', await createUser(ROLES.ORGANIZATION_ADMIN, orgA));
    principals.set('orgAdminB', await createUser(ROLES.ORGANIZATION_ADMIN, orgB));
    principals.set('portalAdmin', await createUser(ROLES.PORTAL_ADMIN, orgA));
    principals.set(
      'schoolAdmin',
      await createUser(ROLES.SCHOOL_ADMIN, orgA, { schoolId: id('a1') }),
    );

    const student = async (
      key: string,
      schoolId: string | null,
      categoryId: string | null,
      org = orgA,
    ) => {
      const principal = await createUser(ROLES.STUDENT, org, { schoolId, categoryId });
      ids[key] = principal.userId;
      principals.set(key, principal);
      return principal.userId;
    };
    const s1 = await student('s1', id('a1'), id('cat1'));
    const s2 = await student('s2', id('a1'), id('cat2'));
    const s3 = await student('s3', id('a2'), id('cat1'));
    const s4 = await student('s4', id('a2'), null);
    const s5 = await student('s5', id('a1'), id('cat2'));
    const s6 = await student('s6', id('a1'), id('cat2'));
    const s7 = await student('s7', id('a2'), id('cat2'));
    const s8 = await student('s8', id('a2'), id('cat2'));
    const s9 = await student('s9', id('a1'), id('cat1'));
    const s10 = await student('s10', id('a1'), id('cat1'));
    const s11 = await student('s11', id('b1'), id('catB'), orgB);
    const s12 = await student('s12', id('a1'), id('cat1'));
    const s13 = await student('s13', id('a1'), id('cat1'));

    const p1 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s1,
      status: 'SUCCEEDED',
      amount: '1000.00',
      at: ist('2026-11-05T10:00:00'),
    });
    await transaction(p1, 'CHARGE', 'FAILED', '1000.00', ist('2026-11-05T09:00:00'), 'card');
    await transaction(p1, 'CHARGE', 'SUCCEEDED', '1000.00', ist('2026-11-05T10:00:00'), 'UPI');
    ids.p1 = p1;

    const p2 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s2,
      status: 'PARTIALLY_REFUNDED',
      amount: '1000.00',
      refunded: '200.00',
      at: ist('2026-11-06T10:00:00'),
    });
    await transaction(p2, 'CHARGE', 'SUCCEEDED', '1000.00', ist('2026-11-06T10:00:00'), 'card');
    await transaction(p2, 'REFUND', 'SUCCEEDED', '200.00', ist('2026-11-20T10:00:00'), null);
    await transaction(p2, 'REFUND', 'FAILED', '300.00', ist('2026-11-19T10:00:00'), null);

    const p3 = await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: s3,
      status: 'REFUNDED',
      amount: '1000.00',
      refunded: '1000.00',
      at: ist('2026-11-07T10:00:00'),
    });
    await transaction(p3, 'CHARGE', 'SUCCEEDED', '1000.00', ist('2026-11-07T10:00:00'), 'upi');
    await transaction(p3, 'REFUND', 'SUCCEEDED', '1000.00', ist('2026-12-02T10:00:00'), null);

    const p4 = await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: s4,
      status: 'PARTIALLY_REFUNDED',
      amount: '500.00',
      refunded: '100.00',
      at: ist('2026-10-25T10:00:00'),
    });
    await transaction(p4, 'CHARGE', 'SUCCEEDED', '500.00', ist('2026-10-25T10:00:00'), 'card');
    await transaction(p4, 'REFUND', 'SUCCEEDED', '100.00', ist('2026-11-10T10:00:00'), null);

    const p5 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s5,
      status: 'PENDING',
      amount: '1000.00',
      at: ist('2026-11-08T10:00:00'),
    });
    await transaction(p5, 'CHARGE', 'PENDING', '1000.00', ist('2026-11-08T10:00:00'), 'upi');
    await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s6,
      status: 'CREATED',
      amount: '1000.00',
      at: ist('2026-11-09T10:00:00'),
    });
    const p7 = await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: s7,
      status: 'FAILED',
      amount: '1000.00',
      at: ist('2026-11-11T10:00:00'),
    });
    await transaction(p7, 'CHARGE', 'FAILED', '1000.00', ist('2026-11-11T10:00:00'), 'card');
    await payment({
      organizationId: orgA,
      schoolId: id('a2'),
      studentId: s8,
      status: 'CANCELLED',
      amount: '1000.00',
      at: ist('2026-11-12T10:00:00'),
    });

    const p9 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s9,
      status: 'PARTIALLY_REFUNDED',
      amount: '1000.00',
      refunded: '50.00',
      at: ist('2026-11-16T10:00:00'),
    });
    await transaction(p9, 'CHARGE', 'SUCCEEDED', '1000.00', ist('2026-11-16T10:00:00'), 'upi');
    const p12 = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s12,
      status: 'SUCCEEDED',
      amount: '700.00',
      at: ist('2026-11-30T23:30:00'),
    });
    await transaction(p12, 'CHARGE', 'SUCCEEDED', '700.00', ist('2026-11-30T23:30:00'), 'upi');

    // Outside the default view: USD, the day before the period, an exam fee, organization B.
    await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s10,
      status: 'SUCCEEDED',
      amount: '20.00',
      currency: 'USD',
      at: ist('2026-11-17T10:00:00'),
    });
    await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s13,
      status: 'SUCCEEDED',
      amount: '999.00',
      at: ist('2026-10-31T23:30:00'),
    });
    const level = await database.db
      .insertInto('exam_levels')
      .values({ organization_id: orgA, code: `L1-${run}`, name: 'Level 1', sequence: 1 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const exam = await database.db
      .insertInto('exams')
      .values({
        organization_id: orgA,
        category_id: id('cat1'),
        exam_level_id: level.id,
        code: `EX-${run}`,
        title: 'Exam',
        status: 'SCHEDULED',
        starts_at: ist('2026-12-20T10:00:00'),
        ends_at: ist('2026-12-20T12:00:00'),
        duration_minutes: 60,
        total_marks: 100,
        pass_marks: 50,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { rows } = await sql<{ id: string }>`
      insert into exam_registrations (organization_id, school_id, exam_id, student_id, status)
      values (${orgA}, ${id('a1')}, ${exam.id}, ${s1}, 'PENDING_PAYMENT') returning id
    `.execute(database.db);
    const examFee = await payment({
      organizationId: orgA,
      schoolId: id('a1'),
      studentId: s1,
      status: 'SUCCEEDED',
      amount: '300.00',
      at: ist('2026-11-15T10:00:00'),
      examRegistrationId: rows[0]?.id ?? '',
    });
    await transaction(
      examFee,
      'CHARGE',
      'SUCCEEDED',
      '300.00',
      ist('2026-11-15T10:00:00'),
      'netbanking',
    );
    const pB = await payment({
      organizationId: orgB,
      schoolId: id('b1'),
      studentId: s11,
      status: 'SUCCEEDED',
      amount: '1000.00',
      at: ist('2026-11-05T10:00:00'),
    });
    await transaction(pB, 'CHARGE', 'SUCCEEDED', '1000.00', ist('2026-11-05T10:00:00'), 'wallet');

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

  // --- access -------------------------------------------------------------------------------------

  it('is for Organization Admins only and never takes an organization id', async () => {
    const paths = [
      '/options',
      '/summary',
      '/trends',
      '/by-school',
      '/by-category',
      '/by-payment-mode',
      '/payment-status',
      '/discounts',
      '/transactions',
      '/reconciliation',
    ];
    for (const path of paths) {
      expect((await get(null, path)).statusCode, path).toBe(401);
      for (const who of ['portalAdmin', 'schoolAdmin', 's1']) {
        expect((await get(who, path)).statusCode, `${who} ${path}`).toBe(403);
      }
      expect((await get('orgAdminA', path)).statusCode, path).toBe(200);
    }
    expect((await get('orgAdminA', `/summary?organizationId=${orgB}`)).statusCode).toBe(400);
    // Another organization's school or category is indistinguishable from a missing one.
    for (const query of [
      `schoolId=${id('b1')}`,
      `categoryId=${id('catB')}`,
      `schoolId=${randomUUID()}`,
    ]) {
      expect((await get('orgAdminA', `/summary?${query}`)).statusCode, query).toBe(400);
    }
    expect((await get('orgAdminA', '/summary?from=2026-11-30&to=2026-11-01')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/summary?from=2026-11-01')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/summary?from=2025-01-01&to=2026-11-30')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/trends?period=cycle')).statusCode).toBe(400);
    expect((await get('orgAdminA', '/summary?currency=inr')).statusCode).toBe(400);
  });

  it('lists filters, currencies and which widgets have no data source', async () => {
    const options = data<{
      defaultCurrency: string;
      currencies: string[];
      methods: string[];
      schools: { id: string }[];
      categories: { id: string }[];
      widgets: Record<string, { available: boolean; reason?: string }>;
      filters: Record<string, { available: boolean; reason?: string }>;
    }>(await get('orgAdminA', '/options'));
    expect(options.defaultCurrency).toBe('INR');
    expect(options.currencies).toEqual(['INR', 'USD']);
    expect(options.methods).toEqual(['card', 'netbanking', 'upi']);
    expect(options.schools.map((row) => row.id).sort()).toEqual([id('a1'), id('a2')].sort());
    expect(options.categories.map((row) => row.id)).toEqual([id('cat1'), id('cat2')]);
    expect(options.widgets.summary?.available).toBe(true);
    expect(options.widgets.taxes).toMatchObject({ available: false, reason: 'NO_TAX_DATA' });
    expect(options.widgets.discounts).toMatchObject({
      available: false,
      reason: 'NO_DISCOUNT_DATA',
    });
    expect(options.widgets.reconciliation).toMatchObject({
      available: false,
      reason: 'NO_SETTLEMENT_DATA',
    });
    expect(options.filters.examCycle).toMatchObject({ available: false, reason: 'NO_EXAM_CYCLES' });
  });

  // --- figures ------------------------------------------------------------------------------------

  it('reports gross by paid date, refunds by refund date, and keeps pending and failed out', async () => {
    const summary = data<{
      currency: string;
      purpose: string;
      gross: string;
      collectedCount: number;
      refunds: string;
      refundCount: number;
      net: string;
      taxes: { available: boolean; reason: string };
      undatedRefunds: { count: number; amount: string };
    }>(await get('orgAdminA', `/summary?${NOV}`));
    expect(summary).toMatchObject({
      currency: 'INR',
      purpose: 'REGISTRATION_FEE',
      gross: '4700.00',
      collectedCount: 5,
      refunds: '300.00',
      refundCount: 2,
      net: '4400.00',
      taxes: { available: false, reason: 'NO_TAX_DATA' },
      undatedRefunds: { count: 1, amount: '50.00' },
    });

    // December: nothing collected, s3's full refund dated 12-02.
    expect(
      data<{ gross: string; refunds: string; net: string }>(
        await get('orgAdminA', '/summary?from=2026-12-01&to=2026-12-31'),
      ),
    ).toMatchObject({ gross: '0.00', refunds: '1000.00', net: '-1000.00' });

    // Exam fees join with purpose=ALL; USD stays separate.
    expect(
      data<{ gross: string }>(await get('orgAdminA', `/summary?${NOV}&purpose=ALL`)).gross,
    ).toBe('5000.00');
    expect(
      data<{ gross: string }>(await get('orgAdminA', `/summary?${NOV}&purpose=EXAM_FEE`)).gross,
    ).toBe('300.00');
    expect(
      data<{ gross: string; currency: string }>(
        await get('orgAdminA', `/summary?${NOV}&currency=USD`),
      ),
    ).toMatchObject({ gross: '20.00', currency: 'USD' });
    // Organization B sees only its own payment.
    expect(data<{ gross: string }>(await get('orgAdminB', `/summary?${NOV}`)).gross).toBe(
      '1000.00',
    );
  });

  it('matches the transaction list for the same filters', async () => {
    const page = data<{
      items: {
        paymentId: string;
        status: string;
        paidAmount: string;
        method: string;
        gatewayTransactionId: string | null;
        student: { name: string };
        tax: null;
        discount: null;
        lastRefundAt: string | null;
      }[];
      page: { totalItems: number };
      totals: { count: number; paidAmount: string; refundedAmount: string; amount: string };
    }>(await get('orgAdminA', `/transactions?${NOV}&pageSize=100`));
    expect(page.totals).toMatchObject({ count: 9, paidAmount: '4700.00', amount: '8700.00' });
    expect(page.page.totalItems).toBe(9);
    const sum = page.items.reduce((total, item) => total + Number(item.paidAmount), 0);
    expect(sum).toBe(4700);
    const p1 = page.items.find((item) => item.paymentId === id('p1'));
    // The successful charge, not the earlier failed attempt, gives the method.
    expect(p1).toMatchObject({ method: 'upi', tax: null, discount: null, lastRefundAt: null });
    expect(p1?.gatewayTransactionId).toMatch(/^txn_/);
    // Newest first.
    expect(page.items[0]?.paidAmount).toBe('700.00');

    const succeeded = data<{ totals: { count: number } }>(
      await get('orgAdminA', `/transactions?${NOV}&status=SUCCEEDED`),
    );
    expect(succeeded.totals.count).toBe(2);
    const sorted = data<{ items: { amount: string }[] }>(
      await get('orgAdminA', `/transactions?${NOV}&sort=amount&pageSize=1&page=1`),
    );
    expect(sorted.items[0]?.amount).toBe('700.00');
    expect((await get('orgAdminA', `/transactions?${NOV}&sort=email`)).statusCode).toBe(400);

    const viewed = auditEvents.filter(
      (event) => event.action === 'organization-revenue.transactions.viewed',
    );
    expect(viewed.length).toBeGreaterThanOrEqual(3);
    expect(viewed.at(-1)?.metadata).toMatchObject({ currency: 'INR' });
  });

  it('breaks revenue down by school, category, method and status', async () => {
    const bySchool = data<{ items: ({ school: { id: string } | null } & Breakdown)[] }>(
      await get('orgAdminA', `/by-school?${NOV}`),
    );
    expect(bySchool.items.map((row) => row.school?.id)).toEqual([id('a1'), id('a2')]);
    expect(bySchool.items[0]).toMatchObject({
      gross: '3700.00',
      collectedCount: 4,
      refunds: '200.00',
      net: '3500.00',
      pendingAmount: '2000.00',
      pendingCount: 2,
    });
    expect(bySchool.items[1]).toMatchObject({
      gross: '1000.00',
      refunds: '100.00',
      net: '900.00',
      failedAmount: '2000.00',
      failedCount: 2,
    });
    const byName = data<{ items: { school: { id: string } | null }[] }>(
      await get('orgAdminA', `/by-school?${NOV}&sort=-name`),
    );
    expect(byName.items.map((row) => row.school?.id)).toEqual([id('a2'), id('a1')]);
    const oneSchool = data<{ items: { school: { id: string } | null; gross: string }[] }>(
      await get('orgAdminA', `/by-school?${NOV}&schoolId=${id('a2')}`),
    );
    expect(oneSchool.items).toHaveLength(1);

    const byCategory = data<{
      discounts: { available: boolean };
      items: ({ category: { id: string } | null; paymentCount: number } & Breakdown)[];
    }>(await get('orgAdminA', `/by-category?${NOV}`));
    expect(byCategory.discounts.available).toBe(false);
    const cat = (key: string | null) =>
      byCategory.items.find((row) => (row.category?.id ?? null) === key);
    expect(cat(id('cat1'))).toMatchObject({ gross: '3700.00', collectedCount: 4 });
    expect(cat(id('cat2'))).toMatchObject({
      gross: '1000.00',
      refunds: '200.00',
      paymentCount: 5,
      pendingCount: 2,
      failedCount: 2,
    });
    expect(cat(null)).toMatchObject({ gross: '0.00', refunds: '100.00', paymentCount: 0 });
    const unassigned = data<{ gross: string; refunds: string }>(
      await get('orgAdminA', `/summary?${NOV}&categoryId=UNASSIGNED`),
    );
    expect(unassigned).toMatchObject({ gross: '0.00', refunds: '100.00' });

    const modes = data<{
      modes: { ONLINE: Breakdown; OFFLINE: { available: boolean; reason: string } };
      payerTypes: {
        INDIVIDUAL: Breakdown;
        SCHOOL_SPONSORED: { available: boolean; reason: string };
      };
      methods: ({ method: string } & Breakdown)[];
    }>(await get('orgAdminA', `/by-payment-mode?${NOV}`));
    expect(modes.modes.ONLINE).toMatchObject({ gross: '4700.00', refunds: '300.00' });
    expect(modes.modes.OFFLINE).toMatchObject({ available: false, reason: 'NO_OFFLINE_PAYMENTS' });
    expect(modes.payerTypes.SCHOOL_SPONSORED).toMatchObject({
      available: false,
      reason: 'NO_SPONSOR_DATA',
    });
    const method = (name: string) => modes.methods.find((row) => row.method === name);
    expect(method('upi')).toMatchObject({ gross: '3700.00', pendingAmount: '1000.00' });
    expect(method('card')).toMatchObject({
      gross: '1000.00',
      refunds: '300.00',
      failedAmount: '1000.00',
    });
    expect(method('unknown')).toMatchObject({
      gross: '0.00',
      pendingAmount: '1000.00',
      failedAmount: '1000.00',
    });
    expect(
      data<{ gross: string }>(await get('orgAdminA', `/summary?${NOV}&method=UPI`)).gross,
    ).toBe('3700.00');

    const status = data<{
      statuses: { status: string; count: number; amount: string; refundedAmount: string }[];
      groups: { group: string; count: number; amount: string }[];
      reversals: { available: boolean };
    }>(await get('orgAdminA', `/payment-status?${NOV}`));
    expect(status.statuses.map((row) => row.status)).toEqual([
      'CREATED',
      'PENDING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
      'PARTIALLY_REFUNDED',
      'REFUNDED',
    ]);
    expect(status.statuses.find((row) => row.status === 'PARTIALLY_REFUNDED')).toMatchObject({
      count: 2,
      amount: '2000.00',
      refundedAmount: '250.00',
    });
    expect(status.groups).toEqual([
      { group: 'COLLECTED', count: 5, amount: '4700.00' },
      { group: 'PENDING', count: 2, amount: '2000.00' },
      { group: 'FAILED', count: 2, amount: '2000.00' },
    ]);
    expect(status.reversals.available).toBe(false);
  });

  it('fills every trend bucket and adds up to the summary', async () => {
    const days = data<{
      points: { key: string; gross: string; refunds: string }[];
      examCycle: { available: boolean };
    }>(await get('orgAdminA', `/trends?${NOV}`));
    expect(days.points).toHaveLength(30);
    expect(days.examCycle.available).toBe(false);
    expect(days.points.find((point) => point.key === '2026-11-30')?.gross).toBe('700.00');
    expect(days.points.find((point) => point.key === '2026-11-01')?.gross).toBe('0.00');
    const weeks = data<{
      points: { key: string; from: string; to: string; gross: string; refunds: string }[];
    }>(await get('orgAdminA', `/trends?${NOV}&period=week`));
    expect(weeks.points.map((point) => point.key)).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
    ]);
    expect(weeks.points[0]).toMatchObject({ from: '2026-11-01', to: '2026-11-01' });
    const total = (key: 'gross' | 'refunds') =>
      weeks.points.reduce((sum, point) => sum + Number(point[key]), 0);
    expect(total('gross')).toBe(4700);
    expect(total('refunds')).toBe(300);
    const months = data<{ points: { key: string; net: string }[] }>(
      await get('orgAdminA', '/trends?from=2026-10-01&to=2026-12-31&period=month'),
    );
    expect(months.points.map((point) => [point.key, point.net])).toEqual([
      ['2026-10-01', '1499.00'], // 500 on 10-25 and 999 on 10-31 23:30 IST
      ['2026-11-01', '4400.00'],
      ['2026-12-01', '-1000.00'],
    ]);
  });

  it('reports discounts and reconciliation as unavailable, with internal totals only', async () => {
    const discounts = data<{ discounts: { reason: string }; coupons: { reason: string } }>(
      await get('orgAdminA', `/discounts?${NOV}`),
    );
    expect(discounts.discounts.reason).toBe('NO_DISCOUNT_DATA');
    const reconciliation = data<{
      status: string;
      gateway: null;
      internal: { successfulCount: number; collectedAmount: string; refundAmount: string };
    }>(await get('orgAdminA', `/reconciliation?${NOV}`));
    expect(reconciliation).toMatchObject({
      status: 'NOT_AVAILABLE',
      gateway: null,
      internal: { successfulCount: 5, collectedAmount: '4700.00', refundAmount: '300.00' },
    });
  });
});

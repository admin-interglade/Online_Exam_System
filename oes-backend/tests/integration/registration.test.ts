import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { todayInTimeZone } from '../../src/modules/auth/registration.rules.js';
import type { InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Student self-registration (OES-33) against a real PostgreSQL database. Set
 * TEST_DATABASE_URL to enable (CI provides one). Every run uses a fresh organization id and
 * unique emails, so it never collides with earlier data.
 */
const url = process.env.TEST_DATABASE_URL;
const REGISTER = '/api/v1/auth/register';
const OPTIONS = '/api/v1/auth/registration-options';

/** A date of birth that makes the student `age` today (birthday a month ago, mid-month). */
function bornYearsAgo(age: number): string {
  const [year = 0, month = 1] = todayInTimeZone(new Date()).split('-').map(Number);
  const birthMonth = month === 1 ? 12 : month - 1;
  const birthYear = (month === 1 ? year - 1 : year) - age;
  return `${String(birthYear)}-${String(birthMonth).padStart(2, '0')}-01`;
}

interface RegistrationResponse {
  data: {
    accountId: string;
    status: string;
    category: { status: string; id: string | null; name: string | null };
  };
}

interface ErrorBody {
  error: { code: string; details?: { field?: string; issue: string }[] };
}

describe.skipIf(!url)('student registration (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const run = randomUUID().slice(0, 8);
  const mobilePrefix = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  let database: DatabaseHandle;
  let app: TestApp;
  let auditSink: InMemoryAuditSink;
  let schoolId: string;
  let inactiveSchoolId: string;
  let middleCategoryId: string;
  let sequence = 0;

  /** A valid body with a unique email and mobile, for a 12-year-old in grade 6. */
  function body(overrides: Record<string, unknown> = {}) {
    sequence += 1;
    return {
      name: 'Asha Verma',
      dateOfBirth: bornYearsAgo(12),
      age: 99, // Client-sent age must be ignored.
      grade: 6,
      gender: 'FEMALE',
      schoolId,
      parentGuardianName: 'Rahul Verma',
      email: `Student.${run}.${sequence}@Example.com`,
      mobile: `+91 9${mobilePrefix} ${String(sequence).padStart(4, '0')}`,
      address: '12 Lake Road, Pune',
      password: 'correct horse battery staple',
      ...overrides,
    };
  }

  /** `inject` returns a chainable thenable; awaiting it here gives a plain Response. */
  const register = async (payload: unknown): Promise<InjectResponse> =>
    await app.inject({
      method: 'POST',
      url: REGISTER,
      headers: { origin: ALLOWED_ORIGIN },
      payload: payload,
    });

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    const migrated = await createMigrator(database.db).migrateToLatest();
    expect(migrated.error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);

    const schools = await database.db
      .insertInto('schools')
      .values([
        { organization_id: organizationId, name: 'Test Public School', city: 'Pune' },
        { organization_id: organizationId, name: 'Closed School', is_active: false },
      ])
      .returning(['id', 'name'])
      .execute();
    schoolId = schools.find((school) => school.name === 'Test Public School')?.id ?? '';
    inactiveSchoolId = schools.find((school) => school.name === 'Closed School')?.id ?? '';

    const categories = await database.db
      .insertInto('student_categories')
      .values([
        {
          organization_id: organizationId,
          code: 'MIDDLE',
          name: 'Middle',
          min_age: 10,
          max_age: 13,
          min_grade: 5,
          max_grade: 7,
        },
        // Overlaps MIDDLE only for grade 8, to exercise the ambiguous case.
        {
          organization_id: organizationId,
          code: 'A',
          name: 'A',
          min_age: 12,
          max_age: 15,
          min_grade: 8,
          max_grade: 8,
        },
        {
          organization_id: organizationId,
          code: 'B',
          name: 'B',
          min_age: 12,
          max_age: 15,
          min_grade: 8,
          max_grade: 8,
        },
      ])
      .returning(['id', 'code'])
      .execute();
    middleCategoryId = categories.find((category) => category.code === 'MIDDLE')?.id ?? '';

    ({ app, auditSink } = await buildTestApp({
      env: { ...env, AUTH_REGISTRATION_ORGANIZATION_ID: organizationId },
    }));
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  it('lists only active schools of the organization in the options', async () => {
    const response = await app.inject({ method: 'GET', url: OPTIONS });
    expect(response.statusCode).toBe(200);
    const { data } = response.json<{
      data: { schools: { id: string }[]; grades: unknown[]; genders: unknown[] };
    }>();
    expect(data.schools.map((school) => school.id)).toEqual([schoolId]);
    expect(data.grades).toHaveLength(12);
    expect(data.genders.length).toBeGreaterThan(0);
  });

  it('creates a Pending Payment account, assigns the category, and returns no personal data', async () => {
    const payload = body();
    const response = await register(payload);
    expect(response.statusCode).toBe(201);

    const { data } = response.json<RegistrationResponse>();
    expect(data.status).toBe('PENDING_PAYMENT');
    expect(data.category).toEqual({ status: 'ASSIGNED', id: middleCategoryId, name: 'Middle' });
    expect(response.body).not.toMatch(/Asha|Rahul|example\.com|Lake Road|password/i);

    const user = await database.db
      .selectFrom('users')
      .selectAll()
      .where('id', '=', data.accountId)
      .executeTakeFirstOrThrow();
    expect(user.status).toBe('PENDING_PAYMENT');
    const roles = await database.db
      .selectFrom('user_roles')
      .select('role_code')
      .where('user_id', '=', data.accountId)
      .execute();
    expect(roles.map((row) => row.role_code)).toEqual(['STUDENT']);
    expect(user.email).toBe(payload.email.toLowerCase());
    expect(user.mobile).not.toMatch(/\s/);
    expect(user.password_hash).toMatch(/^\$scrypt\$/);
    expect(user.password_hash).not.toContain(payload.password);

    const profile = await database.db
      .selectFrom('student_profiles')
      .selectAll()
      .where('user_id', '=', data.accountId)
      .executeTakeFirstOrThrow();
    expect(profile.age_at_registration).toBe(12);
    expect(profile.category_status).toBe('ASSIGNED');

    expect(auditSink.events.at(-1)).toMatchObject({
      action: 'auth.student.registered',
      outcome: 'success',
      resource: { type: 'user', id: data.accountId },
    });
  });

  it('flags the student for review when no category matches', async () => {
    const response = await register(body({ grade: 11, dateOfBirth: bornYearsAgo(16) }));
    expect(response.statusCode).toBe(201);
    const { data } = response.json<RegistrationResponse>();
    expect(data.category).toEqual({ status: 'PENDING_REVIEW', id: null, name: null });

    const profile = await database.db
      .selectFrom('student_profiles')
      .select(['category_status', 'category_review_reason'])
      .where('user_id', '=', data.accountId)
      .executeTakeFirstOrThrow();
    expect(profile).toEqual({
      category_status: 'PENDING_REVIEW',
      category_review_reason: 'NO_MATCHING_CATEGORY',
    });
  });

  it('counts the age on the configured cut-off date, in the options and the category', async () => {
    // 14 today (MIDDLE is 10–13), but 13 on 31 December of the year they turned 13.
    const dateOfBirth = bornYearsAgo(14);
    const cutoff = `${String(Number(dateOfBirth.slice(0, 4)) + 13)}-12-31`;
    const setting = await database.db
      .insertInto('system_settings')
      .values({
        scope: 'ORGANIZATION',
        organization_id: organizationId,
        school_id: null,
        key: 'registration.age-cutoff-date',
        value: JSON.stringify(cutoff),
        description: null,
        created_by: null,
        updated_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    try {
      const options = await app.inject({ method: 'GET', url: OPTIONS });
      expect(options.json<{ data: { ageAsOf: string } }>().data.ageAsOf).toBe(cutoff);

      const response = await register(body({ dateOfBirth }));
      expect(response.statusCode).toBe(201);
      const { data } = response.json<RegistrationResponse>();
      expect(data.category).toEqual({ status: 'ASSIGNED', id: middleCategoryId, name: 'Middle' });
      const profile = await database.db
        .selectFrom('student_profiles')
        .select('age_at_registration')
        .where('user_id', '=', data.accountId)
        .executeTakeFirstOrThrow();
      expect(profile.age_at_registration).toBe(13);
    } finally {
      await database.db.deleteFrom('system_settings').where('id', '=', setting.id).execute();
    }
  });

  it('flags the student for review when several categories match', async () => {
    const response = await register(body({ grade: 8, dateOfBirth: bornYearsAgo(13) }));
    expect(response.statusCode).toBe(201);
    expect(response.json<RegistrationResponse>().data.category.status).toBe('PENDING_REVIEW');
  });

  it('accepts a school typed under "Other"', async () => {
    const response = await register(body({ schoolId: null, schoolNameOther: 'Hill View School' }));
    expect(response.statusCode).toBe(201);
  });

  it('rejects a duplicate email and mobile with field-level messages', async () => {
    const first = body();
    expect((await register(first)).statusCode).toBe(201);

    const response = await register(
      body({ email: first.email.toUpperCase(), mobile: first.mobile.replaceAll(' ', '') }),
    );
    expect(response.statusCode).toBe(409);
    const { error } = response.json<ErrorBody>();
    expect(error.code).toBe('CONFLICT');
    expect(error.details?.map((detail) => detail.field).sort()).toEqual([
      'body.email',
      'body.mobile',
    ]);
  });

  it('turns a concurrent duplicate into a 409, never a 500 or a partial account', async () => {
    const payload = body();
    const responses = await Promise.all([register(payload), register(payload)]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409]);

    const count = await database.db
      .selectFrom('users')
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .where('email', '=', payload.email.toLowerCase())
      .executeTakeFirstOrThrow();
    expect(Number(count.total)).toBe(1);
  });

  it('rejects an unknown or inactive school', async () => {
    for (const id of [randomUUID(), inactiveSchoolId]) {
      const response = await register(body({ schoolId: id }));
      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorBody>().error.details?.[0]?.field).toBe('body.schoolId');
    }
  });

  it('rejects a date of birth outside the allowed age range', async () => {
    const response = await register(body({ dateOfBirth: '2099-01-01' }));
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.details?.[0]?.field).toBe('body.dateOfBirth');
  });
});

import { afterEach, describe, expect, it } from 'vitest';

import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
} from '../helpers/test-app.js';

/**
 * Registration checks that need no database: request-schema validation and the closed state.
 * Database-backed behaviour is covered in registration.test.ts.
 */
const ORGANIZATION_ID = '0193a7c0-0000-7000-8000-0000000000aa';
const REGISTER = '/api/v1/auth/register';

const validBody = {
  name: 'Asha Verma',
  dateOfBirth: '2014-05-20',
  grade: 6,
  gender: 'FEMALE',
  schoolNameOther: 'Riverside School',
  parentGuardianName: 'Rahul Verma',
  email: 'asha@example.com',
  mobile: '+91 98765 43210',
  address: '12 Lake Road, Pune',
  password: 'correct horse battery staple',
};

describe('POST /api/v1/auth/register (validation)', () => {
  let app: TestApp | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function start(env: Record<string, string> = {}) {
    ({ app } = await buildTestApp({
      env: { AUTH_REGISTRATION_ORGANIZATION_ID: ORGANIZATION_ID, ...env },
    }));
    return app;
  }

  const post = async (target: TestApp, payload: unknown): Promise<InjectResponse> =>
    await target.inject({
      method: 'POST',
      url: REGISTER,
      headers: { origin: ALLOWED_ORIGIN },
      payload: payload,
    });

  it('rejects missing and malformed fields with field-level details', async () => {
    const response = await post(await start(), {
      ...validBody,
      email: 'not-an-email',
      grade: 13,
      gender: 'X',
    });
    expect(response.statusCode).toBe(400);
    const { error } = response.json<{ error: { code: string; details: { field: string }[] } }>();
    expect(error.code).toBe('VALIDATION_FAILED');
    const fields = error.details.map((detail) => detail.field);
    expect(fields).toEqual(expect.arrayContaining(['body.email', 'body.grade', 'body.gender']));
  });

  it('rejects a short password and unknown fields', async () => {
    const short = await post(await start(), { ...validBody, password: 'short' });
    expect(short.statusCode).toBe(400);

    const extra = await post(app as TestApp, { ...validBody, status: 'ACTIVE' });
    expect(extra.statusCode).toBe(400);
  });

  it('requires exactly one of schoolId and schoolNameOther', async () => {
    const target = await start();
    const neither = await post(target, { ...validBody, schoolNameOther: undefined });
    expect(neither.statusCode).toBe(400);
    expect(neither.body).toContain('body.schoolId');

    const both = await post(target, {
      ...validBody,
      schoolId: '0193a7c0-0000-7000-8000-0000000000bb',
    });
    expect(both.statusCode).toBe(400);
    expect(both.body).toContain('body.schoolNameOther');
  });

  it('is closed (503) while no registration organization is configured', async () => {
    ({ app } = await buildTestApp());
    const response = await post(app, validBody);
    expect(response.statusCode).toBe(503);
    expect(response.json<{ error: { code: string } }>().error.code).toBe('SERVICE_UNAVAILABLE');

    const options = await app.inject({ method: 'GET', url: '/api/v1/auth/registration-options' });
    expect(options.statusCode).toBe(503);
  });

  it('applies the stricter per-IP rate limit to well-formed requests', async () => {
    // Validation runs before route guards, so malformed bodies are rejected (cheaply) before
    // this limiter; well-formed ones count. Without an organization they stop at 503.
    ({ app } = await buildTestApp({ env: { AUTH_REGISTER_RATE_LIMIT_MAX: '2' } }));
    expect((await post(app, validBody)).statusCode).toBe(503);
    expect((await post(app, validBody)).statusCode).toBe(503);
    const limited = await post(app, validBody);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});

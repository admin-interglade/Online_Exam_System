import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { MockEmailProvider } from '../../src/integrations/email/email-provider.js';
import { ProviderError } from '../../src/integrations/errors.js';
import { MockSmsProvider } from '../../src/integrations/sms/sms-provider.js';
import { requireVerifiedContacts } from '../../src/modules/auth/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Email and mobile OTP verification (OES-34) against a real PostgreSQL database. Set
 * TEST_DATABASE_URL to enable. Each test registers its own student.
 */
const url = process.env.TEST_DATABASE_URL;
const COOKIE = 'oes_registration';
const BASE = '/api/v1/auth';

interface Channel {
  type: 'email' | 'mobile';
  status: string;
  failureReason: string | null;
  destination: string;
  verificationId: string | null;
  attemptsRemaining: number;
  resendsRemaining: number;
  resendAvailableInSeconds: number | null;
  expiresInSeconds: number | null;
}

describe.skipIf(!url)('contact verification (PostgreSQL)', () => {
  const organizationId = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  let database: DatabaseHandle;
  let app: TestApp;
  let cooldownApp: TestApp;
  /** The principal the fake session resolver returns for the guard test. */
  let signedIn: Principal | null = null;
  let sequence = 0;

  const env = () => ({
    DATABASE_URL: url ?? '',
    DATABASE_STARTUP_RETRIES: '0',
    AUTH_REGISTRATION_ORGANIZATION_ID: organizationId,
  });

  beforeAll(async () => {
    database = createDatabase(testConfig(env()), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, organizationId);

    ({ app } = await buildTestApp({
      env: { ...env(), AUTH_OTP_RESEND_COOLDOWN_SECONDS: '0' },
      sessionResolver: { resolve: () => Promise.resolve(signedIn) },
      routes: (target) => {
        target.api.post('/probe/payment', { preHandler: requireVerifiedContacts }, async () => ({
          ok: true,
        }));
      },
    }));
    ({ app: cooldownApp } = await buildTestApp({ env: env() }));
  });

  afterAll(async () => {
    await app.close();
    await cooldownApp.close();
    await database.close();
  });

  /** Registers a fresh student and returns the registration-flow cookie value. */
  async function registerStudent(target: TestApp = app) {
    sequence += 1;
    const response = await target.inject({
      method: 'POST',
      url: `${BASE}/register`,
      headers: { origin: ALLOWED_ORIGIN },
      payload: {
        name: 'Asha Verma',
        dateOfBirth: '2014-01-15',
        grade: 6,
        gender: 'FEMALE',
        schoolNameOther: 'Hill View School',
        parentGuardianName: 'Rahul Verma',
        email: `otp.${run}.${String(sequence)}@example.com`,
        mobile: `+91 8${run}${String(sequence).padStart(4, '0')}`,
        address: '12 Lake Road, Pune',
        password: 'correct horse battery staple',
      },
    });
    expect(response.statusCode).toBe(201);
    const cookie = response.cookies.find((item) => item.name === COOKIE);
    expect(cookie).toBeDefined();
    const accountId = response.json<{ data: { accountId: string } }>().data.accountId;
    return { cookie: cookie?.value ?? '', accountId, setCookie: cookie };
  }

  const call = async (
    target: TestApp,
    method: 'GET' | 'POST',
    path: string,
    cookie: string | null,
    payload?: Record<string, unknown>,
    origin: string = ALLOWED_ORIGIN,
  ): Promise<InjectResponse> =>
    await target.inject({
      method,
      url: `${BASE}${path}`,
      headers: { origin },
      ...(cookie === null ? {} : { cookies: { [COOKIE]: cookie } }),
      ...(payload ? { payload } : {}),
    });

  const send = (cookie: string, type: 'email' | 'mobile', target = app) =>
    call(target, 'POST', '/send-otp', cookie, { type });
  const resend = (cookie: string, verificationId: string, target = app) =>
    call(target, 'POST', '/resend-otp', cookie, { verificationId });
  const verify = (cookie: string, verificationId: string, otp: string) =>
    call(app, 'POST', '/verify-otp', cookie, { verificationId, otp });
  const status = async (cookie: string) =>
    (await call(app, 'GET', '/verification-status', cookie)).json<{
      data: { complete: boolean; nextStep: string; channels: Channel[] };
    }>().data;
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;

  function emailOutbox(target = app) {
    const { email } = target.deps.integrations;
    if (!(email instanceof MockEmailProvider)) throw new Error('expected the mock email adapter');
    return email.outbox;
  }
  function smsOutbox(target = app) {
    const { sms } = target.deps.integrations;
    if (!(sms instanceof MockSmsProvider)) throw new Error('expected the mock SMS adapter');
    return sms.outbox;
  }
  /** The code from the last message sent to the student, read where a student would read it. */
  function lastCode(type: 'email' | 'mobile', target = app): string {
    const text =
      type === 'email'
        ? (emailOutbox(target).at(-1)?.text ?? '')
        : (smsOutbox(target).at(-1)?.body ?? '');
    return /\b(\d{6})\b/.exec(text)?.[1] ?? '';
  }
  const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

  async function sendAndGetId(cookie: string, type: 'email' | 'mobile') {
    const response = await send(cookie, type);
    expect(response.statusCode).toBe(200);
    return response.json<{ data: Channel & { sent: boolean } }>().data;
  }

  it('issues a signed, HttpOnly, SameSite=Strict registration cookie', async () => {
    const { setCookie } = await registerStudent();
    expect(setCookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api' });
  });

  it('rejects a missing or forged registration cookie without revealing anything', async () => {
    expect((await call(app, 'GET', '/verification-status', null)).statusCode).toBe(401);
    const forged = `${randomUUID()}.${String(Math.floor(Date.now() / 1000) + 600)}.forged`;
    expect((await call(app, 'GET', '/verification-status', forged)).statusCode).toBe(401);
    expect((await send(forged, 'email')).statusCode).toBe(401);
  });

  it('starts with both contact methods unverified and masked', async () => {
    const { cookie } = await registerStudent();
    const state = await status(cookie);
    expect(state.complete).toBe(false);
    expect(state.nextStep).toBe('VERIFY_CONTACT');
    expect(state.channels.map((channel) => [channel.type, channel.status])).toEqual([
      ['email', 'NOT_SENT'],
      ['mobile', 'NOT_SENT'],
    ]);
    expect(state.channels[0]?.destination).toMatch(/^o\*\*\*@example\.com$/);
    expect(state.channels[1]?.destination).toMatch(/^\*+\d{4}$/);
  });

  it('sends a 6-digit code, stores only its hash, and never returns it', async () => {
    const { cookie, accountId } = await registerStudent();
    const response = await send(cookie, 'email');
    expect(response.statusCode).toBe(200);
    const code = lastCode('email');
    expect(code).toMatch(/^\d{6}$/);
    expect(response.body).not.toContain(code);

    const row = await database.db
      .selectFrom('otp_verifications')
      .selectAll()
      .where('user_id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(row.otp_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.otp_hash).not.toContain(code);
    expect(row.delivery_status).toBe('SENT');
    expect(row.expires_at.getTime() - row.last_sent_at.getTime()).toBe(600_000);
  });

  it('does not send another code when send-otp is repeated (no limit bypass)', async () => {
    const { cookie } = await registerStudent();
    const first = await sendAndGetId(cookie, 'mobile');
    const before = smsOutbox().length;
    const again = await sendAndGetId(cookie, 'mobile');
    expect(again).toMatchObject({ sent: false, verificationId: first.verificationId });
    expect(smsOutbox()).toHaveLength(before);
  });

  it('verifies a correct code once, updates only that contact method, and rejects reuse', async () => {
    const { cookie, accountId } = await registerStudent();
    const { verificationId } = await sendAndGetId(cookie, 'email');
    const code = lastCode('email');

    const response = await verify(cookie, verificationId ?? '', code);
    expect(response.statusCode).toBe(200);
    expect(response.json<{ data: unknown }>().data).toEqual({
      type: 'email',
      status: 'VERIFIED',
      complete: false,
      nextStep: 'VERIFY_CONTACT',
    });

    const user = await database.db
      .selectFrom('users')
      .select(['email_verified', 'mobile_verified'])
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(user).toEqual({ email_verified: true, mobile_verified: false });

    const reuse = await verify(cookie, verificationId ?? '', code);
    expect(reuse.statusCode).toBe(409);
    expect(errorCode(reuse)).toBe('OTP_ALREADY_USED');
    expect(errorCode(await resend(cookie, verificationId ?? ''))).toBe('OTP_ALREADY_USED');
  });

  it('records every attempt without the submitted code and locks after three wrong codes', async () => {
    const { cookie } = await registerStudent();
    const { verificationId } = await sendAndGetId(cookie, 'email');
    const code = lastCode('email');
    const wrong = wrongCode(code);

    for (const remaining of [2, 1, 0]) {
      const response = await verify(cookie, verificationId ?? '', wrong);
      expect(response.statusCode).toBe(400);
      expect(errorCode(response)).toBe('OTP_INVALID');
      const channel = (await status(cookie)).channels[0];
      expect(channel?.attemptsRemaining).toBe(remaining);
    }
    const locked = await verify(cookie, verificationId ?? '', code);
    expect(locked.statusCode).toBe(429);
    expect(errorCode(locked)).toBe('OTP_ATTEMPTS_EXCEEDED');
    expect((await status(cookie)).channels[0]).toMatchObject({
      status: 'FAILED',
      failureReason: 'ATTEMPTS_EXCEEDED',
    });

    const attempts = await database.db
      .selectFrom('otp_verification_attempts')
      .selectAll()
      .where('verification_id', '=', verificationId ?? '')
      .orderBy('attempted_at')
      .execute();
    expect(attempts.map((attempt) => attempt.result)).toEqual([
      'INVALID',
      'INVALID',
      'INVALID',
      'ATTEMPTS_EXCEEDED',
    ]);
    expect(JSON.stringify(attempts)).not.toContain(code);
    expect(attempts.every((attempt) => attempt.correlation_id !== null)).toBe(true);
  });

  it('rejects an expired code', async () => {
    const { cookie } = await registerStudent();
    const { verificationId } = await sendAndGetId(cookie, 'email');
    await database.db
      .updateTable('otp_verifications')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .where('id', '=', verificationId ?? '')
      .execute();
    const response = await verify(cookie, verificationId ?? '', lastCode('email'));
    expect(response.statusCode).toBe(400);
    expect(errorCode(response)).toBe('OTP_EXPIRED');
    expect((await status(cookie)).channels[0]?.status).toBe('EXPIRED');
  });

  it('resend replaces the code (the old one stops working) and enforces the limit of three', async () => {
    const { cookie } = await registerStudent();
    const { verificationId } = await sendAndGetId(cookie, 'mobile');
    const id = verificationId ?? '';
    const oldCode = lastCode('mobile');

    for (const remaining of [2, 1, 0]) {
      const response = await resend(cookie, id);
      expect(response.statusCode).toBe(200);
      expect(response.json<{ data: Channel }>().data.resendsRemaining).toBe(remaining);
    }
    const limited = await resend(cookie, id);
    expect(limited.statusCode).toBe(429);
    expect(errorCode(limited)).toBe('OTP_RESEND_LIMIT');

    const newCode = lastCode('mobile');
    if (newCode !== oldCode) {
      expect(errorCode(await verify(cookie, id, oldCode))).toBe('OTP_INVALID');
    }
    expect((await verify(cookie, id, newCode)).statusCode).toBe(200);
  });

  it('enforces the resend cooldown on the server, with Retry-After', async () => {
    const { cookie } = await registerStudent(cooldownApp);
    const first = await send(cookie, 'email', cooldownApp);
    const id = first.json<{ data: Channel }>().data.verificationId ?? '';
    const response = await resend(cookie, id, cooldownApp);
    expect(response.statusCode).toBe(429);
    expect(errorCode(response)).toBe('OTP_RESEND_COOLDOWN');
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('lets only one of two concurrent requests use a code', async () => {
    const { cookie } = await registerStudent();
    const { verificationId } = await sendAndGetId(cookie, 'email');
    const code = lastCode('email');
    const responses = await Promise.all([
      verify(cookie, verificationId ?? '', code),
      verify(cookie, verificationId ?? '', code),
    ]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
  });

  it('reports a delivery failure honestly and allows an uncounted retry', async () => {
    const { cookie } = await registerStudent();
    const email = app.deps.integrations.email;
    const spy = vi
      .spyOn(email, 'send')
      .mockRejectedValueOnce(new ProviderError('email', 'timeout'));
    const response = await send(cookie, 'email');
    spy.mockRestore();
    expect(response.statusCode).toBe(502);
    expect(errorCode(response)).toBe('OTP_DELIVERY_FAILED');

    const channel = (await status(cookie)).channels[0];
    expect(channel).toMatchObject({
      status: 'FAILED',
      failureReason: 'DELIVERY_FAILED',
      resendAvailableInSeconds: 0,
      resendsRemaining: 3,
    });
    const retry = await resend(cookie, channel?.verificationId ?? '');
    expect(retry.statusCode).toBe(200);
    expect(retry.json<{ data: Channel }>().data).toMatchObject({
      status: 'PENDING',
      resendsRemaining: 3,
    });
  });

  it('rejects OTP requests from a foreign origin (CSRF)', async () => {
    const { cookie } = await registerStudent();
    const response = await call(
      app,
      'POST',
      '/send-otp',
      cookie,
      { type: 'email' },
      'https://evil.example',
    );
    expect(response.statusCode).toBe(403);
    expect(errorCode(response)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('blocks protected student workflows until every required contact is verified', async () => {
    const { cookie, accountId } = await registerStudent();
    signedIn = {
      userId: accountId,
      sessionId: 'test-session',
      roles: [ROLES.STUDENT],
      permissions: [],
      tenant: { organizationId },
      expiresAt: new Date(Date.now() + 60_000),
    };
    const probe = () =>
      app.inject({ method: 'POST', url: '/probe/payment', headers: { origin: ALLOWED_ORIGIN } });

    const blocked = await probe();
    expect(blocked.statusCode).toBe(403);
    expect(errorCode(blocked)).toBe('CONTACT_VERIFICATION_REQUIRED');

    for (const type of ['email', 'mobile'] as const) {
      const { verificationId } = await sendAndGetId(cookie, type);
      expect((await verify(cookie, verificationId ?? '', lastCode(type))).statusCode).toBe(200);
    }
    const state = await status(cookie);
    expect(state).toMatchObject({ complete: true, nextStep: 'PAY_REGISTRATION_FEE' });
    expect((await probe()).statusCode).toBe(200);
    signedIn = null;
  });
});

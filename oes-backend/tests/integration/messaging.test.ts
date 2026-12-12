import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { ProviderError } from '../../src/integrations/errors.js';
import { MockSmsProvider, type SmsProvider } from '../../src/integrations/sms/sms-provider.js';
import { computeHmacSignature } from '../../src/integrations/webhooks/signature.js';
import { MockWhatsAppProvider } from '../../src/integrations/whatsapp/whatsapp-provider.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  MessageDeliveryService,
  MessageNotificationQueue,
  MESSAGING_WEBHOOK_HEADERS,
} from '../../src/modules/message-notifications/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * SMS templates, the SMS / WhatsApp queue, callbacks, email fallback, channel configuration and
 * student preferences against PostgreSQL. Set TEST_DATABASE_URL. The suite runs in order.
 */
const url = process.env.TEST_DATABASE_URL;
const SMS_TEMPLATES = '/api/v1/admin/sms-templates';
const EMAIL_TEMPLATES = '/api/v1/admin/email-templates';
const WHATSAPP = '/api/v1/admin/whatsapp-templates';
const NOTIFICATIONS = '/api/v1/admin/message-notifications';
const CHANNELS = '/api/v1/admin/notification-channels';
const PREFERENCES = '/api/v1/student/notification-preferences';
const HISTORY = '/api/v1/student/notification-history';
const WEBHOOK = '/api/v1/webhooks/messaging/delivery-events';
const WEBHOOK_SECRET = 'test-messaging-webhook-secret-0123456789abcdef';
const HOUR = 3_600_000;
const DLT_ID = '1107160000000012345';

interface Envelope<T> {
  data: T;
  meta?: { pagination: { totalItems: number } };
}

interface Summary {
  notificationId: string;
  reference: string;
  eventType: string;
  channel: string;
  recipientPhone: string;
  templateName: string;
  templateVersion: number | null;
  provider: string | null;
  providerMessageId: string | null;
  status: string;
  retryCount: number;
  failureReason: string | null;
  fallback: {
    status: string;
    emailNotificationId: string | null;
    emailStatus: string | null;
    detail: string | null;
  };
  allowedActions: string[];
}

interface Detail extends Summary {
  sensitive: boolean;
  attemptCount: number;
  manualRetryCount: number;
  failure: { code: string; reason: string } | null;
  attempts: { attemptNumber: number; outcome: string; errorCode: string | null }[];
  statusHistory: { fromStatus: string | null; toStatus: string; source: string }[];
}

interface Channels {
  sms: {
    enabled: boolean;
    provider: string;
    senderId: string | null;
    dltEntityId: string | null;
    dltStatus: string;
    activeTemplateCount: number;
  };
  whatsapp: { available: boolean; enabled: boolean; approvedTemplateCount: number };
  webhook: { status: string; lastReceivedAt: string | null };
  canManage: boolean;
}

interface WhatsappTemplate {
  templateId: string;
  templateName: string;
  approvalStatus: string;
  isActive: boolean;
  eventType: string | null;
  activationBlockers: string[];
}

describe.skipIf(!url)('SMS and WhatsApp notifications API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const phones: Record<string, string> = {};
  const emails: Record<string, string> = {};
  const queue = new MessageNotificationQueue();
  let database: DatabaseHandle;
  let app: TestApp;
  let sms: MockSmsProvider;
  let whatsapp: MockWhatsAppProvider;
  let delivery: MessageDeliveryService;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;
  const ids: Record<string, string> = {};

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
  const errorCode = (response: InjectResponse) =>
    response.json<{ error: { code: string } }>().error.code;
  const userId = (who: string) => principals.get(who)?.userId ?? '';

  async function createUser(role: Role, organizationId: string, key: string): Promise<void> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const email = `msg.${run}.${n}@example.com`;
    const mobile = `+917${run}${n}`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        display_name: `${key} ${run}`,
        email,
        mobile,
        password_hash: 'scrypt$unused',
        status: 'ACTIVE',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await database.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: role })
      .execute();
    phones[key] = mobile;
    emails[key] = email;
    principals.set(key, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant:
        role === ROLES.STUDENT
          ? null
          : { organizationId, schoolId: role === ROLES.SCHOOL_ADMIN ? randomUUID() : null },
      expiresAt: new Date(Date.now() + HOUR),
    });
  }

  const resultMessage = (who: string, key: string, channel: 'SMS' | 'WHATSAPP' = 'SMS') =>
    queue.enqueue(database.db, {
      organizationId: orgA,
      channel,
      eventType: 'EXAM_RESULT',
      recipient: { userId: userId(who), phone: phones[who] ?? '', name: `Name of ${who}` },
      data: {
        studentName: `Name of ${who}`,
        examName: 'Level 1 Exam',
        resultUrl: `https://portal.example.com/r/${key}`,
        ignored: 'dropped',
      },
      description: 'Your Level 1 Exam result is available',
      reference: { module: 'results', id: key },
      idempotencyKey: `result:${channel}:${key}`,
      maxAttempts: 3,
    });

  const otpMessage = (who: string, key: string, otp: string, now?: Date) =>
    queue.enqueue(database.db, {
      organizationId: orgA,
      channel: 'SMS',
      eventType: 'OTP_VERIFICATION',
      recipient: { userId: userId(who), phone: phones[who] ?? '' },
      data: { otp, validityMinutes: 10 },
      description: `Your code is ${otp}`,
      idempotencyKey: `otp:${key}`,
      maxAttempts: 3,
      ...(now ? { now } : {}),
    });

  function deliveryWith(provider: SmsProvider, now: () => Date = () => new Date()) {
    return new MessageDeliveryService({
      db: database.db,
      sms: provider,
      whatsapp,
      audit: app.deps.audit,
      logger: pino({ level: 'silent' }),
      retryBaseSeconds: 60,
      now,
    });
  }

  async function drain(service: MessageDeliveryService = delivery) {
    let guard = 0;
    while ((await service.runOnce()) && guard < 50) guard += 1;
  }

  const failing = (kind: 'bad_request' | 'unauthorized' | 'timeout'): SmsProvider => ({
    name: 'mock',
    send: () =>
      Promise.reject(new ProviderError('mock', kind, { message: 'api-key=SECRET went wrong' })),
  });

  const detail = async (id: string, who = 'portalAdmin') =>
    data<Detail>(await call('GET', who, `${NOTIFICATIONS}/${id}`));

  const queued = (result: Awaited<ReturnType<typeof resultMessage>>): string => {
    if (!result.queued) throw new Error(`not queued: ${result.reason}`);
    return result.notificationId;
  };

  function webhook(body: unknown, sign = true) {
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    return app.inject({
      method: 'POST',
      url: WEBHOOK,
      headers: {
        'content-type': 'application/json',
        ...(sign
          ? {
              [MESSAGING_WEBHOOK_HEADERS.timestamp]: timestamp,
              [MESSAGING_WEBHOOK_HEADERS.signature]: computeHmacSignature(
                WEBHOOK_SECRET,
                timestamp,
                Buffer.from(raw),
              ),
            }
          : {}),
      },
      payload: raw,
    });
  }

  const providerEvent = (type: string, providerMessageId: string | null, eventId: string) => ({
    provider: 'mock',
    events: [
      {
        eventId,
        type,
        providerMessageId: providerMessageId ?? 'none',
        occurredAt: new Date().toISOString(),
      },
    ],
  });

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      MESSAGING_WEBHOOK_SECRET: WEBHOOK_SECRET,
      WHATSAPP_INTEGRATION_ENABLED: 'true',
    };
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    for (const org of [orgA, orgB]) await createTestOrganization(database.db, org);

    await createUser(ROLES.PORTAL_ADMIN, orgA, 'portalAdmin');
    await createUser(ROLES.PORTAL_ADMIN, orgB, 'portalAdminB');
    await createUser(ROLES.ORGANIZATION_ADMIN, orgA, 'orgAdmin');
    await createUser(ROLES.SCHOOL_ADMIN, orgA, 'schoolAdmin');
    await createUser(ROLES.STUDENT, orgA, 'student1');
    await createUser(ROLES.STUDENT, orgA, 'student2');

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
    const { sms: smsProvider, whatsapp: whatsappProvider } = app.deps.integrations;
    if (!(smsProvider instanceof MockSmsProvider)) throw new Error('expected the mock SMS adapter');
    if (!(whatsappProvider instanceof MockWhatsAppProvider)) {
      throw new Error('expected the mock WhatsApp adapter');
    }
    sms = smsProvider;
    whatsapp = whatsappProvider;
    delivery = deliveryWith(sms);
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access -------------------------------------------------------------------------------

  it('enforces roles on every area', async () => {
    for (const path of [SMS_TEMPLATES, WHATSAPP, NOTIFICATIONS, CHANNELS, PREFERENCES, HISTORY]) {
      expect((await call('GET', null, path)).statusCode, path).toBe(401);
    }
    for (const who of ['orgAdmin', 'schoolAdmin', 'student1']) {
      expect((await call('GET', who, SMS_TEMPLATES)).statusCode, who).toBe(403);
      expect((await call('GET', who, WHATSAPP)).statusCode, who).toBe(403);
    }
    for (const who of ['schoolAdmin', 'student1']) {
      expect((await call('GET', who, NOTIFICATIONS)).statusCode, who).toBe(403);
      expect((await call('GET', who, `${NOTIFICATIONS}/summary`)).statusCode, who).toBe(403);
      expect((await call('GET', who, CHANNELS)).statusCode, who).toBe(403);
    }
    for (const who of ['portalAdmin', 'orgAdmin']) {
      expect((await call('GET', who, NOTIFICATIONS)).statusCode, who).toBe(200);
      expect((await call('GET', who, CHANNELS)).statusCode, who).toBe(200);
      expect((await call('GET', who, PREFERENCES)).statusCode, who).toBe(403);
      expect((await call('GET', who, HISTORY)).statusCode, who).toBe(403);
    }
    expect((await call('GET', 'student1', PREFERENCES)).statusCode).toBe(200);
    expect((await call('GET', 'student1', HISTORY)).statusCode).toBe(200);
  });

  // --- channel configuration ----------------------------------------------------------------

  it('starts with every channel off and queues nothing', async () => {
    const response = await call('GET', 'portalAdmin', CHANNELS);
    const channels = data<Channels>(response);
    expect(channels.sms).toMatchObject({
      enabled: false,
      provider: 'mock',
      dltStatus: 'INCOMPLETE',
    });
    expect(channels.whatsapp).toMatchObject({ available: true, enabled: false });
    expect(channels.webhook.status).toBe('WAITING');
    expect(channels.canManage).toBe(true);
    // Nothing that looks like a credential is part of the contract.
    expect(response.body).not.toMatch(/secret|apiKey|api_key|token|password/i);
    expect(response.body).not.toContain(WEBHOOK_SECRET);
    expect(await resultMessage('student1', 'too-early')).toEqual({
      queued: false,
      reason: 'CHANNEL_DISABLED',
    });
  });

  it('lets only a Portal Admin change the configuration, with validation and audit', async () => {
    const body = {
      sms: { enabled: true, senderId: 'OESEXM', dltEntityId: '1101234567890' },
      whatsapp: { enabled: false },
    };
    expect((await call('PUT', 'orgAdmin', CHANNELS, body)).statusCode).toBe(403);
    const incomplete = await call('PUT', 'portalAdmin', CHANNELS, {
      ...body,
      sms: { enabled: true, senderId: '', dltEntityId: null },
    });
    expect(incomplete.statusCode).toBe(400);
    expect(
      (
        await call('PUT', 'portalAdmin', CHANNELS, {
          ...body,
          sms: { ...body.sms, senderId: 'bad sender!' },
        })
      ).statusCode,
    ).toBe(400);
    // Credentials are not manageable fields.
    expect((await call('PUT', 'portalAdmin', CHANNELS, { ...body, apiKey: 'x' })).statusCode).toBe(
      400,
    );

    const saved = data<Channels>(await call('PUT', 'portalAdmin', CHANNELS, body));
    expect(saved.sms).toMatchObject({ enabled: true, senderId: 'OESEXM', dltStatus: 'CONFIGURED' });
    const audit = auditEvents.filter(
      (event) => event.action === 'notification-channels.settings.updated',
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata.changed).toEqual(
      expect.arrayContaining(['sms.enabled', 'sms.senderId', 'sms.dltEntityId']),
    );
    expect(data<Channels>(await call('GET', 'orgAdmin', CHANNELS)).canManage).toBe(false);
    // The other organization is untouched.
    expect(data<Channels>(await call('GET', 'portalAdminB', CHANNELS)).sms.enabled).toBe(false);
  });

  // --- SMS templates ------------------------------------------------------------------------

  it('validates, previews and gates the activation of an SMS template', async () => {
    expect(await resultMessage('student1', 'no-template')).toEqual({
      queued: false,
      reason: 'NO_ACTIVE_TEMPLATE',
    });
    const preview = data<{
      text: string;
      characterCount: number;
      segments: number;
      validation: { valid: boolean; unsupportedPlaceholders: string[] };
    }>(
      await call('POST', 'portalAdmin', `${SMS_TEMPLATES}/preview`, {
        eventType: 'EXAM_RESULT',
        templateText: 'Hi {{studentName}} {{nope}}',
        dltTemplateId: DLT_ID,
      }),
    );
    expect(preview.validation.valid).toBe(false);
    expect(preview.validation.unsupportedPlaceholders).toEqual(['nope']);
    expect(preview.characterCount).toBeGreaterThanOrEqual(preview.text.length);

    const created = data<{
      id: string;
      status: string;
      version: number;
      validation: { valid: boolean; dltValidation: { valid: boolean } };
    }>(
      await call('POST', 'portalAdmin', SMS_TEMPLATES, {
        eventType: 'EXAM_RESULT',
        language: 'en',
        templateText: 'Hi {{studentName}}, your {{examName}} result: {{resultUrl}}',
      }),
      201,
    );
    ids.template = created.id;
    expect(created.status).toBe('DRAFT');
    expect(created.validation.dltValidation.valid).toBe(false);
    expect(
      (
        await call('POST', 'portalAdmin', SMS_TEMPLATES, {
          eventType: 'EXAM_RESULT',
          language: 'en',
          templateText: 'again {{studentName}} {{examName}} {{resultUrl}}',
        })
      ).statusCode,
    ).toBe(409);

    // No DLT template ID: the backend refuses the activation.
    const refused = await call('PATCH', 'portalAdmin', `${SMS_TEMPLATES}/${created.id}/status`, {
      status: 'ACTIVE',
    });
    expect(refused.statusCode).toBe(422);
    expect(errorCode(refused)).toBe('SMS_TEMPLATE_INVALID');

    data(
      await call('PUT', 'portalAdmin', `${SMS_TEMPLATES}/${created.id}`, {
        templateText: 'Hi {{studentName}}, your {{examName}} result: {{resultUrl}}',
        dltTemplateId: DLT_ID,
      }),
    );
    const active = data<{ status: string; activeVersion: number; dltTemplateId: string }>(
      await call('PATCH', 'portalAdmin', `${SMS_TEMPLATES}/${created.id}/status`, {
        status: 'ACTIVE',
      }),
    );
    expect(active).toMatchObject({ status: 'ACTIVE', dltTemplateId: DLT_ID });
    const list = await call(
      'GET',
      'portalAdmin',
      `${SMS_TEMPLATES}?eventType=EXAM_RESULT&status=ACTIVE`,
    );
    expect(data<{ id: string }[]>(list).map((item) => item.id)).toEqual([created.id]);
    expect(data<unknown[]>(await call('GET', 'portalAdminB', SMS_TEMPLATES))).toEqual([]);
  });

  // --- queue and delivery -------------------------------------------------------------------

  it('queues once per business event and sends with the sender and DLT IDs', async () => {
    const first = await resultMessage('student1', 'r1');
    ids.r1 = queued(first);
    expect(await resultMessage('student1', 'r1')).toMatchObject({ queued: true, duplicate: true });
    expect(
      await queue.enqueue(database.db, {
        organizationId: orgA,
        channel: 'SMS',
        eventType: 'EXAM_RESULT',
        recipient: { phone: '98765' },
        data: { studentName: 'x', examName: 'y', resultUrl: 'z' },
        idempotencyKey: 'bad-phone',
        maxAttempts: 3,
      }),
    ).toEqual({ queued: false, reason: 'INVALID_RECIPIENT' });

    expect((await detail(ids.r1)).status).toBe('QUEUED');
    const before = sms.outbox.length;
    await drain();
    expect(sms.outbox).toHaveLength(before + 1);
    expect(sms.outbox.at(-1)).toMatchObject({
      to: phones.student1,
      body: 'Hi Name of student1, your Level 1 Exam result: https://portal.example.com/r/r1',
      senderId: 'OESEXM',
      dltTemplateId: DLT_ID,
    });
    const sent = await detail(ids.r1);
    expect(sent).toMatchObject({
      status: 'SENT',
      channel: 'SMS',
      provider: 'mock',
      attemptCount: 1,
      retryCount: 0,
      sensitive: false,
      allowedActions: [],
    });
    expect(sent.templateVersion).toBeGreaterThanOrEqual(1);
    expect(sent.fallback.status).toBe('NOT_REQUIRED');
    expect(sent.attempts).toHaveLength(1);
    expect(sent.statusHistory.map((item) => item.toStatus)).toEqual(['QUEUED', 'SENT']);
  });

  it('masks the phone number everywhere and isolates organizations', async () => {
    const phone = phones.student1 ?? '';
    const list = await call('GET', 'portalAdmin', `${NOTIFICATIONS}?recipient=${phone.slice(-6)}`);
    const items = data<Summary[]>(list);
    expect(items.map((item) => item.notificationId)).toContain(ids.r1);
    expect(items[0]?.recipientPhone).toBe(`${'*'.repeat(phone.length - 5)}${phone.slice(-4)}`);
    const one = await call('GET', 'orgAdmin', `${NOTIFICATIONS}/${ids.r1 ?? ''}`);
    for (const body of [list.body, one.body]) {
      expect(body).not.toContain(phone);
      expect(body).not.toContain(phone.slice(1));
      expect(body).not.toContain('portal.example.com/r/r1');
    }
    const byUser = await call(
      'GET',
      'portalAdmin',
      `${NOTIFICATIONS}?recipient=${userId('student1')}`,
    );
    expect(data<Summary[]>(byUser).length).toBeGreaterThan(0);
    expect(data<Summary[]>(await call('GET', 'portalAdminB', NOTIFICATIONS))).toEqual([]);
    expect((await call('GET', 'portalAdminB', `${NOTIFICATIONS}/${ids.r1 ?? ''}`)).statusCode).toBe(
      404,
    );
  });

  // --- callbacks ----------------------------------------------------------------------------

  it('applies signed provider callbacks once', async () => {
    const message = await detail(ids.r1 ?? '');
    const body = providerEvent('DELIVERED', message.providerMessageId, `evt-${run}-1`);
    expect((await webhook(body, false)).statusCode).toBe(401);
    expect(data(await webhook(body))).toMatchObject({ received: 1, applied: 1 });
    expect(data(await webhook(body))).toMatchObject({ applied: 0, duplicates: 1 });
    const delivered = await detail(ids.r1 ?? '');
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.statusHistory.at(-1)).toMatchObject({
      toStatus: 'DELIVERED',
      source: 'PROVIDER',
    });
    // A late failure after delivery changes nothing.
    expect(
      data(await webhook(providerEvent('FAILED', message.providerMessageId, `evt-${run}-2`))),
    ).toMatchObject({ ignored: 1 });
    expect((await detail(ids.r1 ?? '')).status).toBe('DELIVERED');
    const channels = data<Channels>(await call('GET', 'portalAdmin', CHANNELS));
    expect(channels.webhook.status).toBe('HEALTHY');
  });

  // --- failure, retry, fallback -------------------------------------------------------------

  it('retries temporary failures, then fails and reports why no fallback email went out', async () => {
    ids.r2 = queued(await resultMessage('student1', 'r2'));
    let clock = Date.now();
    const flaky = deliveryWith(failing('timeout'), () => new Date(clock));
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(await flaky.runOnce()).toBe(true);
      const state = await detail(ids.r2);
      if (attempt < 3) {
        expect(state).toMatchObject({ status: 'QUEUED', retryCount: attempt });
        expect(state.failureReason).toBe('The provider did not answer in time.');
        // Not due yet.
        expect(await flaky.runOnce()).toBe(false);
        clock += HOUR;
      }
    }
    const failed = await detail(ids.r2);
    expect(failed).toMatchObject({ status: 'FAILED', attemptCount: 3, retryCount: 2 });
    expect(failed.failure).toEqual({
      code: 'timeout',
      reason: 'The provider did not answer in time.',
    });
    expect(JSON.stringify(failed)).not.toContain('SECRET');
    expect(failed.attempts.map((item) => item.outcome)).toEqual(['FAILED', 'FAILED', 'FAILED']);
    // No active email template yet: the fallback was needed but could not be queued.
    expect(failed.fallback).toMatchObject({ status: 'FAILED', emailNotificationId: null });
    expect(failed.fallback.detail).toContain('No active email template');
    expect(failed.allowedActions).toEqual(['RETRY']);
    expect((await detail(ids.r2, 'orgAdmin')).allowedActions).toEqual([]);
  });

  it('queues the same event as an email when an SMS finally fails', async () => {
    const template = data<{ id: string }>(
      await call('POST', 'portalAdmin', EMAIL_TEMPLATES, {
        templateName: `Result ${run}`,
        eventType: 'EXAM_RESULT',
        language: 'en',
        subject: 'Your {{examName}} result',
        htmlBody: '<p>Hello {{studentName}}: <a href="{{resultUrl}}">result</a> {{examName}}</p>',
        textBody: 'Hello {{studentName}}: {{resultUrl}} {{examName}}',
      }),
      201,
    );
    data(
      await call('PATCH', 'portalAdmin', `${EMAIL_TEMPLATES}/${template.id}/status`, {
        status: 'ACTIVE',
      }),
    );
    ids.r3 = queued(await resultMessage('student1', 'r3'));
    // The email delivery job of another suite on the same database must not pick the fallback
    // email up: this clock makes it due far in the future.
    const later = () => new Date(Date.now() + 5 * 365 * 24 * HOUR);
    await drain(deliveryWith(failing('bad_request'), later));
    const rejected = await detail(ids.r3);
    // The provider refused the message itself: not retried, and reported as a rejection.
    expect(rejected).toMatchObject({ status: 'REJECTED', attemptCount: 1, allowedActions: [] });
    expect(rejected.fallback).toMatchObject({ status: 'QUEUED', emailStatus: 'QUEUED' });
    const email = await database.db
      .selectFrom('email_notifications')
      .select(['recipient_email', 'event_type', 'reference_id'])
      .where('id', '=', rejected.fallback.emailNotificationId ?? '')
      .executeTakeFirstOrThrow();
    expect(email).toEqual({
      recipient_email: emails.student1,
      event_type: 'EXAM_RESULT',
      reference_id: 'r3',
    });
    const filtered = data<Summary[]>(
      await call('GET', 'portalAdmin', `${NOTIFICATIONS}?status=REJECTED`),
    );
    expect(filtered.map((item) => item.notificationId)).toEqual([ids.r3]);
  });

  it('lets a Portal Admin retry a failed message, within the limit', async () => {
    const path = `${NOTIFICATIONS}/${ids.r2 ?? ''}/retry`;
    expect((await call('POST', 'orgAdmin', path, {})).statusCode).toBe(403);
    expect(
      (await call('POST', 'portalAdmin', `${NOTIFICATIONS}/${ids.r1 ?? ''}/retry`, {})).statusCode,
    ).toBe(409);
    expect(
      (await call('POST', 'portalAdmin', `${NOTIFICATIONS}/${ids.r3 ?? ''}/retry`, {})).statusCode,
    ).toBe(409);
    const requeued = data<Detail>(await call('POST', 'portalAdmin', path, {}));
    expect(requeued).toMatchObject({ status: 'QUEUED', manualRetryCount: 1, allowedActions: [] });
    // The failed attempts above ran on a clock ahead of real time, so order is not asserted.
    expect(
      requeued.statusHistory.some((item) => item.source === 'ADMIN' && item.toStatus === 'QUEUED'),
    ).toBe(true);
    expect((await call('POST', 'portalAdmin', path, {})).statusCode).toBe(409);
    const before = sms.outbox.length;
    await drain();
    expect(sms.outbox).toHaveLength(before + 1);
    expect(await detail(ids.r2 ?? '')).toMatchObject({ status: 'SENT', attemptCount: 4 });
    expect(
      auditEvents.filter((event) => event.action === 'message-notifications.notification.retried'),
    ).toHaveLength(1);
  });

  // --- one-time passwords -------------------------------------------------------------------

  it('never stores, shows, retries or falls back a one-time password', async () => {
    const template = data<{ id: string }>(
      await call('POST', 'portalAdmin', SMS_TEMPLATES, {
        eventType: 'OTP_VERIFICATION',
        language: 'en',
        templateText: '{{otp}} is your code, valid {{validityMinutes}} min.',
        dltTemplateId: DLT_ID,
      }),
      201,
    );
    data(
      await call('PATCH', 'portalAdmin', `${SMS_TEMPLATES}/${template.id}/status`, {
        status: 'ACTIVE',
      }),
    );
    ids.otp1 = queued(await otpMessage('student1', 'o1', '482913'));
    await drain();
    expect(sms.outbox.at(-1)?.body).toBe('482913 is your code, valid 10 min.');
    const stored = await database.db
      .selectFrom('message_notifications')
      .select(['payload', 'description'])
      .where('id', '=', ids.otp1)
      .executeTakeFirstOrThrow();
    expect(stored.payload).toEqual({});
    expect(stored.description).toBe('One-time password');

    ids.otp2 = queued(await otpMessage('student1', 'o2', '771045'));
    await drain(deliveryWith(failing('unauthorized')));
    const failed = await detail(ids.otp2);
    expect(failed).toMatchObject({ status: 'FAILED', sensitive: true, allowedActions: [] });
    expect(failed.fallback.status).toBe('NOT_REQUIRED');
    expect(
      (await call('POST', 'portalAdmin', `${NOTIFICATIONS}/${ids.otp2}/retry`, {})).statusCode,
    ).toBe(409);

    // Too old to be useful: expired instead of sent late.
    ids.otp3 = queued(await otpMessage('student1', 'o3', '990011'));
    const before = sms.outbox.length;
    await drain(deliveryWith(sms, () => new Date(Date.now() + HOUR)));
    expect(sms.outbox).toHaveLength(before);
    expect((await detail(ids.otp3)).status).toBe('EXPIRED');

    for (const path of [
      NOTIFICATIONS,
      `${NOTIFICATIONS}/${ids.otp1}`,
      `${NOTIFICATIONS}/${ids.otp2}`,
    ]) {
      const body = (await call('GET', 'portalAdmin', path)).body;
      for (const otp of ['482913', '771045', '990011']) expect(body).not.toContain(otp);
    }
    const history = (await call('GET', 'student1', HISTORY)).body;
    for (const otp of ['482913', '771045', '990011']) expect(history).not.toContain(otp);
    const leftovers = await database.db
      .selectFrom('message_notifications')
      .select('payload')
      .where('event_type', '=', 'OTP_VERIFICATION')
      .where('organization_id', '=', orgA)
      .execute();
    expect(leftovers.every((row) => Object.keys(row.payload).length === 0)).toBe(true);
  });

  // --- preferences --------------------------------------------------------------------------

  it('saves a student’s own preferences and enforces them where messages are queued', async () => {
    const initial = data<{
      preferences: Record<string, boolean>;
      mandatory: { code: string }[];
      unavailableChannels: string[];
      updatedAt: string | null;
    }>(await call('GET', 'student1', PREFERENCES));
    expect(initial.preferences).toEqual({
      sms: true,
      whatsapp: true,
      email: true,
      promotional: false,
    });
    expect(initial.mandatory.map((item) => item.code)).toEqual(
      expect.arrayContaining(['OTP_VERIFICATION', 'SECURITY_ALERT']),
    );
    expect(initial.unavailableChannels).toEqual(['WHATSAPP']);
    expect(initial.updatedAt).toBeNull();

    const off = { sms: false, whatsapp: true, email: false, promotional: false };
    expect((await call('PUT', 'portalAdmin', PREFERENCES, off)).statusCode).toBe(403);
    expect((await call('PUT', 'student1', PREFERENCES, { ...off, otp: false })).statusCode).toBe(
      400,
    );
    const saved = data<{ preferences: Record<string, boolean>; updatedAt: string | null }>(
      await call('PUT', 'student1', PREFERENCES, off),
    );
    expect(saved.preferences).toEqual(off);
    expect(saved.updatedAt).not.toBeNull();

    expect(await resultMessage('student1', 'opted-out')).toEqual({
      queued: false,
      reason: 'OPTED_OUT',
    });
    // Mandatory events ignore the preference; other students are unaffected.
    expect((await otpMessage('student1', 'o4', '135790')).queued).toBe(true);
    ids.s2 = queued(await resultMessage('student2', 's2'));
    await drain();

    data(await call('PUT', 'student1', PREFERENCES, { ...off, sms: true }));
  });

  // --- WhatsApp -----------------------------------------------------------------------------

  it('takes WhatsApp approval from the provider only', async () => {
    const empty = data<{ available: boolean; templates: WhatsappTemplate[] }>(
      await call('GET', 'portalAdmin', WHATSAPP),
    );
    expect(empty).toMatchObject({ available: true, templates: [] });
    const synced = data<{ templates: WhatsappTemplate[]; lastSyncedAt: string | null }>(
      await call('POST', 'portalAdmin', `${WHATSAPP}/sync`, {}),
    );
    expect(synced.templates.map((item) => [item.templateName, item.approvalStatus])).toEqual([
      ['exam_reminder', 'PENDING'],
      ['exam_result_ready', 'APPROVED'],
      ['payment_received', 'APPROVED'],
    ]);
    const pending = synced.templates.find((item) => item.templateName === 'exam_reminder');
    const result = synced.templates.find((item) => item.templateName === 'exam_result_ready');
    const mapping = {
      eventType: 'EXAM_RESULT',
      variables: ['studentName', 'examName', 'resultUrl'],
    };

    // The approval status is not a request field.
    expect(
      (
        await call('PATCH', 'portalAdmin', `${WHATSAPP}/${pending?.templateId ?? ''}`, {
          eventType: 'EXAM_REMINDER',
          variables: ['studentName', 'examName', 'examDate'],
          isActive: true,
          approvalStatus: 'APPROVED',
        })
      ).statusCode,
    ).toBe(400);
    const notApproved = await call(
      'PATCH',
      'portalAdmin',
      `${WHATSAPP}/${pending?.templateId ?? ''}`,
      {
        eventType: 'EXAM_REMINDER',
        variables: ['studentName', 'examName', 'examDate'],
        isActive: true,
      },
    );
    expect(notApproved.statusCode).toBe(400);
    const wrongVariables = await call(
      'PATCH',
      'portalAdmin',
      `${WHATSAPP}/${result?.templateId ?? ''}`,
      {
        eventType: 'EXAM_RESULT',
        variables: ['studentName', 'otp'],
        isActive: true,
      },
    );
    expect(wrongVariables.statusCode).toBe(400);
    expect(
      (
        await call('PATCH', 'portalAdmin', `${WHATSAPP}/${result?.templateId ?? ''}`, {
          eventType: 'OTP_VERIFICATION',
          variables: ['otp'],
          isActive: false,
        })
      ).statusCode,
    ).toBe(400);

    const active = data<WhatsappTemplate>(
      await call('PATCH', 'portalAdmin', `${WHATSAPP}/${result?.templateId ?? ''}`, {
        ...mapping,
        isActive: true,
      }),
    );
    expect(active).toMatchObject({
      isActive: true,
      eventType: 'EXAM_RESULT',
      activationBlockers: [],
    });

    // The channel is still off for the organization.
    expect(await resultMessage('student2', 'w0', 'WHATSAPP')).toEqual({
      queued: false,
      reason: 'CHANNEL_DISABLED',
    });
    const channels = data<Channels>(
      await call('PUT', 'portalAdmin', CHANNELS, {
        sms: { enabled: true, senderId: 'OESEXM', dltEntityId: '1101234567890' },
        whatsapp: { enabled: true },
      }),
    );
    expect(channels.whatsapp).toMatchObject({ enabled: true, approvedTemplateCount: 2 });

    ids.w1 = queued(await resultMessage('student2', 'w1', 'WHATSAPP'));
    await drain();
    expect(whatsapp.outbox.at(-1)).toMatchObject({
      to: phones.student2,
      templateName: 'exam_result_ready',
      variables: ['Name of student2', 'Level 1 Exam', 'https://portal.example.com/r/w1'],
    });
    const sent = await detail(ids.w1);
    expect(sent).toMatchObject({ status: 'SENT', channel: 'WHATSAPP', templateVersion: null });
    data(await webhook(providerEvent('READ', sent.providerMessageId, `evt-${run}-3`)));
    expect((await detail(ids.w1)).status).toBe('READ');

    // The provider withdraws its approval: the next sync shows it and sending stops.
    const original = whatsapp.templates;
    whatsapp.templates = original.map((item) =>
      item.name === 'exam_result_ready' ? { ...item, approvalStatus: 'PAUSED' as const } : item,
    );
    const paused = data<{ templates: WhatsappTemplate[] }>(
      await call('POST', 'portalAdmin', `${WHATSAPP}/sync`, {}),
    );
    expect(
      paused.templates.find((item) => item.templateName === 'exam_result_ready')?.approvalStatus,
    ).toBe('PAUSED');
    expect(await resultMessage('student2', 'w2', 'WHATSAPP')).toEqual({
      queued: false,
      reason: 'NO_ACTIVE_TEMPLATE',
    });
    whatsapp.templates = original;
  });

  // --- dashboard ----------------------------------------------------------------------------

  it('summarizes the organization’s messages with consistent numbers', async () => {
    await drain();
    const summary = data<{
      range: { from: string; to: string };
      totals: {
        total: number;
        smsSent: number;
        whatsappSent: number;
        delivered: number;
        failed: number;
        pending: number;
        successRate: number | null;
        failureRate: number | null;
        needsReview: number;
      };
      byChannel: { channel: string; total: number }[];
      byStatus: { status: string; count: number }[];
      daily: { date: string; total: number }[];
    }>(await call('GET', 'portalAdmin', `${NOTIFICATIONS}/summary`));
    const all = await call('GET', 'portalAdmin', `${NOTIFICATIONS}?pageSize=100`);
    const items = data<Summary[]>(all);
    const { totals } = summary;
    expect(totals.total).toBe(items.length);
    expect(totals.whatsappSent).toBe(1);
    expect(totals.delivered).toBe(
      items.filter((item) => ['DELIVERED', 'READ'].includes(item.status)).length,
    );
    expect(totals.failed).toBe(
      items.filter((item) => ['FAILED', 'EXPIRED', 'REJECTED'].includes(item.status)).length,
    );
    expect(totals.pending).toBe(items.filter((item) => item.status === 'QUEUED').length);
    expect(totals.needsReview).toBe(
      items.filter((item) => item.allowedActions.includes('RETRY')).length,
    );
    expect(summary.byChannel.reduce((sum, row) => sum + row.total, 0)).toBe(totals.total);
    expect(summary.byStatus.reduce((sum, row) => sum + row.count, 0)).toBe(totals.total);
    expect(summary.byStatus).toHaveLength(7);
    expect(summary.daily).toHaveLength(30);
    expect(summary.daily.reduce((sum, row) => sum + row.total, 0)).toBe(totals.total);
    expect(summary.daily.at(-1)?.date).toBe(summary.range.to);
    expect(totals.successRate).not.toBeNull();

    const whatsappOnly = data<{ totals: { total: number; smsSent: number } }>(
      await call('GET', 'orgAdmin', `${NOTIFICATIONS}/summary?channel=WHATSAPP`),
    );
    expect(whatsappOnly.totals).toMatchObject({ total: 1, smsSent: 0 });
    expect(
      (await call('GET', 'portalAdmin', `${NOTIFICATIONS}/summary?from=2020-01-01&to=2026-01-01`))
        .statusCode,
    ).toBe(400);
    expect(
      data<{ totals: { total: number } }>(
        await call('GET', 'portalAdminB', `${NOTIFICATIONS}/summary`),
      ).totals.total,
    ).toBe(0);
  });

  // --- student history ----------------------------------------------------------------------

  it('shows a student only their own notifications, masked, on every channel', async () => {
    interface Item {
      id: string;
      channel: string;
      recipient: string;
      status: string;
      description: string;
      eventLabel: string;
    }
    const response = await call('GET', 'student1', `${HISTORY}?pageSize=100`);
    const own = data<Item[]>(response);
    expect(own.map((item) => item.id)).toEqual(expect.arrayContaining([ids.r1, ids.r2, ids.r3]));
    expect(own.map((item) => item.id)).not.toContain(ids.s2);
    expect(own.map((item) => item.id)).not.toContain(ids.w1);
    // The fallback email is part of the same history.
    expect(own.some((item) => item.channel === 'EMAIL')).toBe(true);
    expect(response.body).not.toContain(phones.student1);
    expect(response.body).not.toContain(emails.student1);
    expect(Object.keys(own[0] ?? {}).sort()).toEqual(
      [
        'channel',
        'createdAt',
        'description',
        'eventLabel',
        'eventType',
        'id',
        'recipient',
        'sentAt',
        'status',
      ].sort(),
    );
    const emailOnly = data<Item[]>(await call('GET', 'student1', `${HISTORY}?channel=EMAIL`));
    expect(emailOnly.every((item) => item.channel === 'EMAIL')).toBe(true);
    const future = data<Item[]>(await call('GET', 'student1', `${HISTORY}?from=2099-01-01`));
    expect(future).toEqual([]);
    const other = data<Item[]>(await call('GET', 'student2', `${HISTORY}?channel=WHATSAPP`));
    expect(other.map((item) => item.id)).toEqual([ids.w1]);
    expect(
      (await call('GET', 'student1', `${HISTORY}?from=2026-02-01&to=2026-01-01`)).statusCode,
    ).toBe(400);
    const options = data<{ channels: { code: string }[] }>(
      await call('GET', 'student1', `${HISTORY}/options`),
    );
    expect(options.channels.map((item) => item.code)).toEqual(['SMS', 'WHATSAPP', 'EMAIL']);
  });
});

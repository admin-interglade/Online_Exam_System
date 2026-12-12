import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import {
  type EmailMessage,
  type EmailProvider,
  MockEmailProvider,
} from '../../src/integrations/email/email-provider.js';
import { ProviderError } from '../../src/integrations/errors.js';
import { computeHmacSignature } from '../../src/integrations/webhooks/signature.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  EMAIL_WEBHOOK_HEADERS,
  EmailDeliveryService,
  EmailNotificationQueue,
} from '../../src/modules/email-notifications/index.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
  testConfig,
} from '../helpers/test-app.js';

/**
 * Email templates, the delivery queue, provider callbacks and both histories against PostgreSQL.
 * Set TEST_DATABASE_URL. The suite runs in order: later tests use the templates and emails that
 * earlier ones created.
 */
const url = process.env.TEST_DATABASE_URL;
const TEMPLATES = '/api/v1/admin/email-templates';
const NOTIFICATIONS = '/api/v1/admin/email-notifications';
const HISTORY = '/api/v1/student/email-history';
const WEBHOOK = '/api/v1/webhooks/email/delivery-events';
const WEBHOOK_SECRET = 'test-email-webhook-secret-0123456789abcdef';
const HOUR = 3_600_000;

interface Envelope<T> {
  data: T;
  meta?: { pagination: { totalItems: number; page: number; pageSize: number } };
}

interface Validation {
  valid: boolean;
  unsupportedPlaceholders: string[];
  invalidPlaceholders: string[];
  missingRequiredPlaceholders: { name: string; missingIn: string[] }[];
}

interface Template {
  id: string;
  templateName: string;
  eventType: string;
  language: string;
  version: number;
  subject: string;
  status: string;
  latestVersionStatus: string;
  activeVersion: number | null;
  htmlBody: string;
  textBody: string;
  validation: Validation;
  placeholders: { name: string; required: boolean }[];
  createdBy: { id: string; name: string | null } | null;
}

interface NotificationSummary {
  notificationId: string;
  reference: string;
  eventType: string;
  recipientEmail: string;
  templateName: string;
  templateVersion: number;
  subject: string;
  status: string;
  provider: string | null;
  retryCount: number;
  sentAt: string | null;
  deliveredAt: string | null;
}

interface NotificationDetail extends NotificationSummary {
  providerMessageId: string | null;
  referenceModule: string | null;
  referenceId: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  failure: { code: string; reason: string } | null;
  attempts: { attemptNumber: number; outcome: string; errorCode: string | null }[];
  statusHistory: { fromStatus: string | null; toStatus: string; source: string }[];
}

const VALID = {
  subject: 'Your {{examName}} result is available',
  htmlBody:
    '<p>Hello {{studentName}}, your {{examName}} result is ready: <a href="{{resultUrl}}">view</a></p>',
  textBody: 'Hello {{studentName}}, your {{examName}} result is ready: {{resultUrl}}',
};

describe.skipIf(!url)('Email templates and notifications API (PostgreSQL)', () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  const queue = new EmailNotificationQueue();
  let database: DatabaseHandle;
  let app: TestApp;
  let outbox: EmailMessage[];
  let delivery: EmailDeliveryService;
  let auditEvents: { action: string; outcome: string; metadata: Record<string, unknown> }[];
  let sequence = 0;
  let templateId = '';
  const emails: Record<string, string> = {};

  const headers = (who: string | null) => ({
    origin: ALLOWED_ORIGIN,
    ...(who ? { 'x-test-user': who } : {}),
  });
  const call = (method: string, who: string | null, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: headers(who),
      ...(payload === undefined ? {} : { payload }),
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<Envelope<T>>().data;
  };
  const error = (response: InjectResponse) =>
    response.json<{ error: { code: string; details?: { field?: string; issue: string }[] } }>()
      .error;
  const userId = (who: string) => principals.get(who)?.userId ?? '';

  async function createUser(role: Role, organizationId: string, key: string): Promise<void> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const email = `email.${run}.${n}@example.com`;
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        display_name: `${key} ${run}`,
        email,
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
    emails[key] = email;
    principals.set(key, {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant:
        role === ROLES.STUDENT
          ? null
          : {
              organizationId,
              schoolId: role === ROLES.SCHOOL_ADMIN ? randomUUID() : null,
            },
      expiresAt: new Date(Date.now() + HOUR),
    });
  }

  const enqueueResult = (who: string, key: string, organizationId = orgA) =>
    queue.enqueue(database.db, {
      organizationId,
      eventType: 'EXAM_RESULT',
      recipient: { userId: userId(who), email: emails[who] ?? '', name: `Name of ${who}` },
      data: {
        studentName: `Name of ${who}`,
        examName: 'Level 1 Exam',
        resultUrl: `https://portal.example.com/results/${key}`,
        score: 85,
        somethingElse: 'dropped',
      },
      reference: { module: 'results', id: key },
      idempotencyKey: `result-published:${key}`,
    });

  async function drain(service: EmailDeliveryService = delivery) {
    let guard = 0;
    while ((await service.runOnce()) && guard < 50) guard += 1;
  }

  const detail = async (id: string, who = 'portalAdmin') =>
    data<NotificationDetail>(await call('GET', who, `${NOTIFICATIONS}/${id}`));

  function deliveryWith(provider: EmailProvider, now: () => Date, maxAttempts = 3) {
    return new EmailDeliveryService({
      db: database.db,
      email: provider,
      audit: app.deps.audit,
      logger: pino({ level: 'silent' }),
      maxAttempts,
      retryBaseSeconds: 60,
      now,
    });
  }

  function webhook(body: unknown, options: { sign?: boolean; timestamp?: number } = {}) {
    const raw = JSON.stringify(body);
    const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
    return app.inject({
      method: 'POST',
      url: WEBHOOK,
      headers: {
        'content-type': 'application/json',
        ...(options.sign === false
          ? {}
          : {
              [EMAIL_WEBHOOK_HEADERS.timestamp]: timestamp,
              [EMAIL_WEBHOOK_HEADERS.signature]: computeHmacSignature(
                WEBHOOK_SECRET,
                timestamp,
                Buffer.from(raw),
              ),
            }),
      },
      payload: raw,
    });
  }

  beforeAll(async () => {
    const env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      EMAIL_WEBHOOK_SECRET: WEBHOOK_SECRET,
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
    const provider = app.deps.integrations.email;
    if (!(provider instanceof MockEmailProvider)) throw new Error('expected the mock adapter');
    outbox = provider.outbox;
    delivery = deliveryWith(provider, () => new Date());
  });

  afterAll(async () => {
    await app.close();
    await database.close();
  });

  // --- access -------------------------------------------------------------------------------

  it('keeps template management for Portal Admins', async () => {
    expect((await call('GET', null, TEMPLATES)).statusCode).toBe(401);
    for (const who of ['orgAdmin', 'schoolAdmin', 'student1']) {
      expect((await call('GET', who, TEMPLATES)).statusCode, who).toBe(403);
      expect((await call('GET', who, `${TEMPLATES}/options`)).statusCode, who).toBe(403);
      expect(
        (
          await call('POST', who, TEMPLATES, {
            templateName: 'x',
            eventType: 'EXAM_RESULT',
            language: 'en',
            ...VALID,
          })
        ).statusCode,
        who,
      ).toBe(403);
    }
    const options = data<{
      eventTypes: { code: string; placeholders: { name: string; required: boolean }[] }[];
      languages: { code: string }[];
    }>(await call('GET', 'portalAdmin', `${TEMPLATES}/options`));
    const result = options.eventTypes.find((event) => event.code === 'EXAM_RESULT');
    expect(result?.placeholders.map((item) => item.name)).toContain('resultUrl');
    expect(options.languages.map((language) => language.code)).toContain('en');
  });

  it('opens the notification history to central admins and the email history to students', async () => {
    expect((await call('GET', null, NOTIFICATIONS)).statusCode).toBe(401);
    expect((await call('GET', null, HISTORY)).statusCode).toBe(401);
    for (const who of ['schoolAdmin', 'student1']) {
      expect((await call('GET', who, NOTIFICATIONS)).statusCode, who).toBe(403);
    }
    for (const who of ['portalAdmin', 'orgAdmin']) {
      expect((await call('GET', who, NOTIFICATIONS)).statusCode, who).toBe(200);
      expect((await call('GET', who, `${NOTIFICATIONS}/options`)).statusCode, who).toBe(200);
      expect((await call('GET', who, HISTORY)).statusCode, who).toBe(403);
    }
    expect((await call('GET', 'student1', HISTORY)).statusCode).toBe(200);
  });

  // --- templates ----------------------------------------------------------------------------

  it('validates required fields and refuses active content', async () => {
    const missing = await call('POST', 'portalAdmin', TEMPLATES, {
      templateName: ' ',
      eventType: 'NOT_AN_EVENT',
      language: 'en',
      subject: '',
      htmlBody: '   ',
      textBody: 'x',
      status: 'ACTIVE',
    });
    expect(missing.statusCode).toBe(400);
    const fields = error(missing).details?.map((item) => item.field) ?? [];
    for (const field of [
      'body.templateName',
      'body.eventType',
      'body.subject',
      'body.htmlBody',
      'body.status',
    ]) {
      expect(fields, field).toContain(field);
    }
    const unsafe = await call('POST', 'portalAdmin', TEMPLATES, {
      templateName: 'Unsafe',
      eventType: 'EXAM_RESULT',
      language: 'en',
      ...VALID,
      htmlBody: '<p onclick="steal()">{{studentName}}</p><script>x()</script>',
    });
    expect(unsafe.statusCode).toBe(400);
    expect(error(unsafe).details?.every((item) => item.field === 'body.htmlBody')).toBe(true);
  });

  it('creates a draft, reports its placeholder problems and refuses a second template', async () => {
    const created = data<Template>(
      await call('POST', 'portalAdmin', TEMPLATES, {
        templateName: 'Exam Result Notification',
        eventType: 'EXAM_RESULT',
        language: 'en',
        subject: 'Result {{paymentAmount}}',
        htmlBody: '<p>Hello {{studentName}} {{student name}}</p>',
        textBody: 'Hello {{studentName}}',
      }),
      201,
    );
    templateId = created.id;
    expect(created).toMatchObject({
      version: 1,
      status: 'DRAFT',
      latestVersionStatus: 'DRAFT',
      activeVersion: null,
      createdBy: { id: userId('portalAdmin') },
    });
    expect(created.validation.valid).toBe(false);
    expect(created.validation.unsupportedPlaceholders).toEqual(['paymentAmount']);
    expect(created.validation.invalidPlaceholders).toEqual(['{{student name}}']);
    expect(created.validation.missingRequiredPlaceholders.map((item) => item.name)).toEqual([
      'examName',
      'resultUrl',
    ]);

    const again = await call('POST', 'portalAdmin', TEMPLATES, {
      templateName: 'Another',
      eventType: 'EXAM_RESULT',
      language: 'en',
      ...VALID,
    });
    expect(again.statusCode).toBe(409);
    expect(error(again).code).toBe('EMAIL_TEMPLATE_EXISTS');
    expect(auditEvents.some((event) => event.action === 'email-templates.template.created')).toBe(
      true,
    );
  });

  it('hides a template from another organization', async () => {
    for (const [method, path, payload] of [
      ['GET', `${TEMPLATES}/${templateId}`, undefined],
      ['PUT', `${TEMPLATES}/${templateId}`, { templateName: 'Mine now', ...VALID }],
      ['PATCH', `${TEMPLATES}/${templateId}/status`, { status: 'ACTIVE' }],
      ['GET', `${TEMPLATES}/${templateId}/versions`, undefined],
      ['POST', `${TEMPLATES}/${templateId}/preview`, {}],
      [
        'POST',
        `${TEMPLATES}/${templateId}/test`,
        { recipientEmail: 'a@example.com', requestId: randomUUID() },
      ],
    ] as const) {
      expect((await call(method, 'portalAdminB', path, payload)).statusCode, path).toBe(404);
    }
    const list = await call('GET', 'portalAdminB', TEMPLATES);
    expect(list.json<Envelope<Template[]>>().data).toEqual([]);
  });

  it('refuses to activate an invalid template, then activates the corrected draft', async () => {
    const refused = await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, {
      status: 'ACTIVE',
    });
    expect(refused.statusCode).toBe(422);
    expect(error(refused).code).toBe('EMAIL_TEMPLATE_INVALID');
    expect(error(refused).details?.length).toBeGreaterThanOrEqual(4);
    expect(
      (
        await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, {
          status: 'INACTIVE',
        })
      ).statusCode,
    ).toBe(409);

    // A draft is edited in place: still version 1.
    const fixed = data<Template>(
      await call('PUT', 'portalAdmin', `${TEMPLATES}/${templateId}`, {
        templateName: 'Exam Result Notification',
        ...VALID,
        baseVersion: 1,
      }),
    );
    expect(fixed).toMatchObject({ version: 1, status: 'DRAFT' });
    expect(fixed.validation.valid).toBe(true);

    const active = data<Template>(
      await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, { status: 'ACTIVE' }),
    );
    expect(active).toMatchObject({ status: 'ACTIVE', activeVersion: 1, version: 1 });
    // Repeating it changes nothing.
    data<Template>(
      await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, { status: 'ACTIVE' }),
    );
    expect(
      auditEvents.filter((event) => event.action === 'email-templates.template.activated'),
    ).toHaveLength(1);
  });

  it('previews saved and unsaved content through the engine with sample data', async () => {
    const saved = data<{
      version: number | null;
      subject: string;
      html: string;
      text: string;
      unresolvedPlaceholders: string[];
    }>(
      await call('POST', 'portalAdmin', `${TEMPLATES}/${templateId}/preview`, {
        sampleData: { studentName: '<b>Asha</b>' },
      }),
    );
    expect(saved.version).toBe(1);
    expect(saved.subject).toBe('Your Level 1 Exam result is available');
    expect(saved.html).toContain('Hello &lt;b&gt;Asha&lt;/b&gt;');
    expect(saved.text).toContain('Hello <b>Asha</b>');
    expect(saved.unresolvedPlaceholders).toEqual([]);

    const unsaved = data<{
      version: number | null;
      html: string;
      unresolvedPlaceholders: string[];
      validation: Validation;
    }>(
      await call('POST', 'portalAdmin', `${TEMPLATES}/preview`, {
        eventType: 'EXAM_RESULT',
        ...VALID,
        htmlBody: `${VALID.htmlBody}<p>{{mystery}}</p>`,
      }),
    );
    expect(unsaved.version).toBeNull();
    expect(unsaved.html).toContain('[mystery]');
    expect(unsaved.unresolvedPlaceholders).toEqual(['mystery']);
    expect(unsaved.validation.unsupportedPlaceholders).toEqual(['mystery']);
    // Nothing was stored by either preview.
    expect(
      data<Template>(await call('GET', 'portalAdmin', `${TEMPLATES}/${templateId}`)).htmlBody,
    ).toBe(VALID.htmlBody);
  });

  it('sends a marked test email once per request and records no notification', async () => {
    const before = outbox.length;
    const requestId = randomUUID();
    const body = { recipientEmail: 'Reviewer@Example.com', requestId };
    const sent = data<{ status: string; subject: string; replayed: boolean; version: number }>(
      await call('POST', 'portalAdmin', `${TEMPLATES}/${templateId}/test`, body),
    );
    expect(sent).toMatchObject({ status: 'SENT', replayed: false, version: 1 });
    expect(sent.subject.startsWith('[TEST] ')).toBe(true);
    const message = outbox[before];
    expect(message?.to).toEqual(['reviewer@example.com']);
    expect(message?.html).toContain('Test email.');
    expect(message?.text.startsWith('*** TEST EMAIL ***')).toBe(true);

    const replay = data<{ replayed: boolean }>(
      await call('POST', 'portalAdmin', `${TEMPLATES}/${templateId}/test`, body),
    );
    expect(replay.replayed).toBe(true);
    expect(outbox).toHaveLength(before + 1);

    expect(
      (
        await call('POST', 'portalAdmin', `${TEMPLATES}/${templateId}/test`, {
          recipientEmail: 'not-an-email',
          requestId: randomUUID(),
        })
      ).statusCode,
    ).toBe(400);
    const list = await call('GET', 'portalAdmin', NOTIFICATIONS);
    expect(list.json<Envelope<unknown[]>>().data).toEqual([]);
    const audit = auditEvents.filter((event) => event.action === 'email-templates.test-email.sent');
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata.recipient).toBe('r***@example.com');
  });

  // --- versions and the queue ---------------------------------------------------------------

  it('keeps the active version when an active template is edited, and pins queued emails to it', async () => {
    expect(await enqueueResult('student1', `r1-${run}`)).toMatchObject({
      queued: true,
      duplicate: false,
    });
    // The same business event again queues nothing new.
    expect(await enqueueResult('student1', `r1-${run}`)).toMatchObject({ duplicate: true });

    const stale = await call('PUT', 'portalAdmin', `${TEMPLATES}/${templateId}`, {
      templateName: 'Exam Result Notification',
      ...VALID,
      subject: 'Changed',
      baseVersion: 7,
    });
    expect(stale.statusCode).toBe(409);

    const edited = data<Template>(
      await call('PUT', 'portalAdmin', `${TEMPLATES}/${templateId}`, {
        templateName: 'Exam result',
        subject: 'New wording: {{examName}} result',
        htmlBody: `<p>Version two.</p>${VALID.htmlBody}`,
        textBody: `Version two. ${VALID.textBody}`,
        baseVersion: 1,
      }),
    );
    expect(edited).toMatchObject({
      templateName: 'Exam result',
      version: 2,
      latestVersionStatus: 'DRAFT',
      status: 'ACTIVE',
      activeVersion: 1,
    });
    // Saving the same content again creates nothing.
    const same = data<Template>(
      await call('PUT', 'portalAdmin', `${TEMPLATES}/${templateId}`, {
        templateName: 'Exam result',
        subject: edited.subject,
        htmlBody: edited.htmlBody,
        textBody: edited.textBody,
      }),
    );
    expect(same.version).toBe(2);

    const activated = data<Template>(
      await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, { status: 'ACTIVE' }),
    );
    expect(activated).toMatchObject({ activeVersion: 2, status: 'ACTIVE' });
    await enqueueResult('student2', `r2-${run}`);

    const versions = data<{ version: number; status: string; isActive: boolean }[]>(
      await call('GET', 'portalAdmin', `${TEMPLATES}/${templateId}/versions`),
    );
    expect(versions.map((item) => [item.version, item.status, item.isActive])).toEqual([
      [2, 'ACTIVE', true],
      [1, 'INACTIVE', false],
    ]);
    const first = data<{ htmlBody: string; subject: string }>(
      await call('GET', 'portalAdmin', `${TEMPLATES}/${templateId}/versions/1`),
    );
    expect(first.htmlBody).toBe(VALID.htmlBody);
    expect(
      (await call('GET', 'portalAdmin', `${TEMPLATES}/${templateId}/versions/9`)).statusCode,
    ).toBe(404);

    const before = outbox.length;
    await drain();
    const [one, two] = outbox.slice(before);
    // Queued before the edit: still the first version's wording.
    expect(one?.subject).toBe('Your Level 1 Exam result is available');
    expect(one?.html).not.toContain('Version two.');
    expect(one?.to).toEqual([emails.student1]);
    expect(two?.subject).toBe('New wording: Level 1 Exam result');
    expect(two?.html).toContain('Version two.');
    expect(two?.html).toContain('Hello Name of student2');
  });

  it('lists and filters templates', async () => {
    data<Template>(
      await call('POST', 'portalAdmin', TEMPLATES, {
        templateName: 'Payment receipt',
        eventType: 'PAYMENT_SUCCESS',
        language: 'en',
        subject: 'Payment {{transactionId}}',
        htmlBody: '<p>{{studentName}} paid {{paymentAmount}} ({{transactionId}})</p>',
        textBody: '{{studentName}} paid {{paymentAmount}} ({{transactionId}})',
        status: 'INACTIVE',
      }),
      201,
    );
    const list = async (query: string) => {
      const response = await call('GET', 'portalAdmin', `${TEMPLATES}?${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<Envelope<Template[]>>();
    };
    expect((await list('sort=templateName')).data.map((item) => item.templateName)).toEqual([
      'Exam result',
      'Payment receipt',
    ]);
    expect((await list('status=ACTIVE')).data.map((item) => item.eventType)).toEqual([
      'EXAM_RESULT',
    ]);
    expect((await list('status=INACTIVE')).data.map((item) => item.eventType)).toEqual([
      'PAYMENT_SUCCESS',
    ]);
    expect((await list('status=DRAFT')).data).toEqual([]);
    expect((await list('eventType=PAYMENT_SUCCESS&language=en')).data).toHaveLength(1);
    expect((await list('language=hi')).data).toEqual([]);
    expect((await list('q=new%20wording')).data).toHaveLength(1);
    expect((await list('q=100%25')).data).toEqual([]);
    const paged = await list('pageSize=1&page=2&sort=templateName');
    expect(paged.data.map((item) => item.templateName)).toEqual(['Payment receipt']);
    expect(paged.meta?.pagination.totalItems).toBe(2);
    expect((await call('GET', 'portalAdmin', `${TEMPLATES}?status=OTHER`)).statusCode).toBe(400);
    expect((await call('GET', 'portalAdmin', `${TEMPLATES}?sort=subject`)).statusCode).toBe(400);
  });

  it('queues nothing without an active template and rejects an event without its required data', async () => {
    const none = await queue.enqueue(database.db, {
      organizationId: orgA,
      eventType: 'PAYMENT_SUCCESS',
      recipient: { email: 'payer@example.com' },
      data: { studentName: 'A', paymentAmount: 'INR 1', transactionId: 'T1' },
      idempotencyKey: `payment:${run}`,
    });
    expect(none).toEqual({ queued: false, reason: 'NO_ACTIVE_TEMPLATE' });
    // Organization B has no template at all.
    expect(await enqueueResult('student1', `other-org-${run}`, orgB)).toEqual({
      queued: false,
      reason: 'NO_ACTIVE_TEMPLATE',
    });
    await expect(
      queue.enqueue(database.db, {
        organizationId: orgA,
        eventType: 'EXAM_RESULT',
        recipient: { email: 'x@example.com' },
        data: { studentName: 'A' },
        idempotencyKey: `incomplete:${run}`,
      }),
    ).rejects.toThrow(/examName/);
  });

  // --- delivery -----------------------------------------------------------------------------

  it('retries a temporary provider failure with a delay, then sends', async () => {
    let clock = new Date('2027-01-10T10:00:00Z');
    let failures = 2;
    const sent: EmailMessage[] = [];
    const flaky: EmailProvider = {
      name: 'flaky',
      send(message) {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(
            new ProviderError('flaky', 'timeout', { message: 'api-key=SECRET timed out' }),
          );
        }
        sent.push(message);
        return Promise.resolve({ providerMessageId: `flaky-${run}`, acceptedAt: clock });
      },
    };
    const service = deliveryWith(flaky, () => clock);
    const queued = await queue.enqueue(database.db, {
      organizationId: orgA,
      eventType: 'EXAM_RESULT',
      recipient: { userId: userId('student1'), email: emails.student1 ?? '' },
      data: { studentName: 'Retry', examName: 'Level 2 Exam', resultUrl: 'https://x.example/r' },
      reference: { module: 'results', id: `retry-${run}` },
      idempotencyKey: `retry:${run}`,
      now: clock,
    });
    if (!queued.queued) throw new Error('not queued');
    const id = queued.notificationId;

    expect(await service.runOnce()).toBe(true);
    let current = await detail(id);
    expect(current).toMatchObject({ status: 'QUEUED', retryCount: 1, attemptCount: 1 });
    expect(current.nextAttemptAt).toBe('2027-01-10T10:01:00.000Z');
    expect(current.failure).toEqual({
      code: 'timeout',
      reason: 'The email provider did not answer in time.',
    });
    // Not due yet.
    expect(await service.runOnce()).toBe(false);

    clock = new Date('2027-01-10T10:01:00Z');
    expect(await service.runOnce()).toBe(true);
    current = await detail(id);
    expect(current).toMatchObject({ status: 'QUEUED', retryCount: 2 });
    expect(current.nextAttemptAt).toBe('2027-01-10T10:03:00.000Z');

    clock = new Date('2027-01-10T10:03:00Z');
    expect(await service.runOnce()).toBe(true);
    current = await detail(id);
    expect(current).toMatchObject({
      status: 'SENT',
      provider: 'flaky',
      providerMessageId: `flaky-${run}`,
      retryCount: 2,
      attemptCount: 3,
      failure: null,
      nextAttemptAt: null,
    });
    expect(current.attempts.map((item) => [item.attemptNumber, item.outcome])).toEqual([
      [1, 'FAILED'],
      [2, 'FAILED'],
      [3, 'SENT'],
    ]);
    expect(current.statusHistory.map((item) => item.toStatus)).toEqual([
      'QUEUED',
      'PROCESSING',
      'QUEUED',
      'PROCESSING',
      'QUEUED',
      'PROCESSING',
      'SENT',
    ]);
    // The provider's own message (which can carry secrets) is never stored or returned.
    expect(JSON.stringify(current)).not.toContain('SECRET');
    expect(sent).toHaveLength(1);
    // Every attempt used one idempotency key.
    expect(sent[0]?.idempotencyKey).toBe(`email-notification:${id}`);
  });

  it('fails at once on a permanent error and after the last attempt on a temporary one', async () => {
    const clock = new Date('2027-01-11T10:00:00Z');
    const rejecting = (kind: 'bad_request' | 'network'): EmailProvider => ({
      name: 'rejecting',
      send: () => Promise.reject(new ProviderError('rejecting', kind)),
    });
    const enqueue = async (key: string) => {
      const queued = await queue.enqueue(database.db, {
        organizationId: orgA,
        eventType: 'EXAM_RESULT',
        recipient: { email: `fail.${run}@example.com` },
        data: { studentName: 'F', examName: 'E', resultUrl: 'https://x.example/r' },
        reference: { module: 'results', id: key },
        idempotencyKey: key,
        now: clock,
      });
      if (!queued.queued) throw new Error('not queued');
      return queued.notificationId;
    };

    const permanent = await enqueue(`permanent:${run}`);
    await deliveryWith(rejecting('bad_request'), () => clock).runOnce();
    const failed = await detail(permanent);
    expect(failed).toMatchObject({ status: 'FAILED', retryCount: 0, attemptCount: 1 });
    expect(failed.failure?.code).toBe('bad_request');
    expect(failed.attempts).toHaveLength(1);

    const exhausted = await enqueue(`exhausted:${run}`);
    // One attempt allowed: the first temporary failure is final.
    await deliveryWith(rejecting('network'), () => clock, 1).runOnce();
    expect(await detail(exhausted)).toMatchObject({ status: 'FAILED', attemptCount: 1 });
    expect(
      auditEvents.filter((event) => event.action === 'email-notifications.notification.failed')
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('cancels emails that are still waiting', async () => {
    const queued = await queue.enqueue(database.db, {
      organizationId: orgA,
      eventType: 'EXAM_RESULT',
      recipient: { email: `cancel.${run}@example.com` },
      data: { studentName: 'C', examName: 'E', resultUrl: 'https://x.example/r' },
      reference: { module: 'exams', id: `cancel-${run}` },
      idempotencyKey: `cancel:${run}`,
    });
    if (!queued.queued) throw new Error('not queued');
    const reference = { module: 'exams', id: `cancel-${run}` };
    expect(await queue.cancelQueued(database.db, { organizationId: orgB, reference })).toBe(0);
    expect(await queue.cancelQueued(database.db, { organizationId: orgA, reference })).toBe(1);
    expect(await queue.cancelQueued(database.db, { organizationId: orgA, reference })).toBe(0);
    const cancelled = await detail(queued.notificationId);
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.statusHistory.at(-1)?.toStatus).toBe('CANCELLED');
    const before = outbox.length;
    await drain();
    expect(outbox).toHaveLength(before);
  });

  // --- provider callbacks -------------------------------------------------------------------

  it('applies signed delivery callbacks once and rejects unsigned or stale ones', async () => {
    const list = await call(
      'GET',
      'portalAdmin',
      `${NOTIFICATIONS}?referenceModule=results&referenceId=r1-${run}`,
    );
    const [row] = list.json<Envelope<NotificationSummary[]>>().data;
    if (!row) throw new Error('missing notification');
    const sent = await detail(row.notificationId);
    expect(sent).toMatchObject({ status: 'SENT', provider: 'mock' });
    const event = (type: string, eventId: string) => ({
      provider: 'mock',
      events: [
        {
          eventId,
          type,
          providerMessageId: sent.providerMessageId,
          occurredAt: new Date().toISOString(),
          ...(type === 'BOUNCED' ? { reason: 'Mailbox full' } : {}),
        },
      ],
    });
    const delivered = event('DELIVERED', `evt-d-${run}`);

    expect((await webhook(delivered, { sign: false })).statusCode).toBe(401);
    expect(
      (await webhook(delivered, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).statusCode,
    ).toBe(401);
    // An unsigned caller learns nothing about the body format.
    expect((await webhook({ nonsense: true }, { sign: false })).statusCode).toBe(401);
    expect((await webhook({ nonsense: true })).statusCode).toBe(400);
    expect((await detail(row.notificationId)).status).toBe('SENT');

    expect(data<Record<string, number>>(await webhook(delivered))).toMatchObject({
      received: 1,
      applied: 1,
    });
    expect((await detail(row.notificationId)).deliveredAt).not.toBeNull();
    // The provider repeats the callback: nothing changes.
    expect(data<Record<string, number>>(await webhook(delivered))).toMatchObject({
      applied: 0,
      duplicates: 1,
    });

    expect(
      data<Record<string, number>>(await webhook(event('BOUNCED', `evt-b-${run}`))),
    ).toMatchObject({
      applied: 1,
    });
    // A late "delivered" after the bounce is recorded but changes nothing.
    expect(
      data<Record<string, number>>(await webhook(event('DELIVERED', `evt-late-${run}`))),
    ).toMatchObject({ applied: 0, ignored: 1 });
    const bounced = await detail(row.notificationId);
    expect(bounced.status).toBe('BOUNCED');
    expect(bounced.failure).toEqual({ code: 'bounced', reason: 'Mailbox full' });
    expect(
      bounced.statusHistory
        .filter((item) => item.source === 'PROVIDER')
        .map((item) => item.toStatus),
    ).toEqual(['DELIVERED', 'BOUNCED', 'BOUNCED']);
  });

  it('asks the provider to repeat a callback that may have overtaken the send record', async () => {
    const unknown = (occurredAt: Date) => ({
      provider: 'mock',
      events: [
        {
          eventId: `evt-u-${run}-${String(occurredAt.getTime())}`,
          type: 'DELIVERED',
          providerMessageId: `never-sent-${run}`,
          occurredAt: occurredAt.toISOString(),
        },
      ],
    });
    expect((await webhook(unknown(new Date()))).statusCode).toBe(409);
    expect(
      data<Record<string, number>>(await webhook(unknown(new Date(Date.now() - HOUR)))),
    ).toMatchObject({ applied: 0, unknown: 1 });
  });

  // --- histories ----------------------------------------------------------------------------

  it('lists the organization history with filters and never returns placeholder values', async () => {
    const list = async (query = '') => {
      const response = await call('GET', 'orgAdmin', `${NOTIFICATIONS}?${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<Envelope<NotificationSummary[]>>();
    };
    const all = await list('pageSize=100');
    expect(all.meta?.pagination.totalItems).toBe(6);
    expect(new Set(all.data.map((item) => item.status))).toEqual(
      new Set(['BOUNCED', 'SENT', 'FAILED', 'CANCELLED']),
    );
    expect(all.data.every((item) => /^EN-\d+$/.test(item.reference))).toBe(true);
    expect(JSON.stringify(all.data)).not.toContain('portal.example.com');

    expect((await list('status=FAILED')).data).toHaveLength(2);
    expect((await list('status=BOUNCED')).data[0]).toMatchObject({
      recipientEmail: emails.student1,
      templateName: 'Exam Result Notification',
      templateVersion: 1,
    });
    expect((await list(`recipient=cancel.${run}`)).data).toHaveLength(1);
    expect((await list('eventType=EXAM_RESULT')).data).toHaveLength(6);
    expect((await list('eventType=PAYMENT_SUCCESS')).data).toEqual([]);
    expect((await list('referenceModule=exams')).data).toHaveLength(1);
    expect((await list(`referenceModule=results&referenceId=retry-${run}`)).data).toHaveLength(1);
    expect((await list('q=new%20wording')).data).toHaveLength(5);
    expect((await list('q=level%202')).data).toHaveLength(1);
    // Three emails were queued on fixed days in January 2027 (organization time zone).
    expect((await list('from=2027-01-10&to=2027-01-10')).data).toHaveLength(1);
    expect((await list('from=2027-01-10&to=2027-01-11')).data).toHaveLength(3);
    expect((await list('to=2020-01-01')).data).toEqual([]);
    const page = await list('pageSize=2&page=2&sort=createdAt');
    expect(page.data).toHaveLength(2);
    expect(page.meta?.pagination).toMatchObject({ page: 2, pageSize: 2, totalItems: 6 });
    for (const bad of [
      'status=NOPE',
      'from=10-01-2027',
      'from=2027-02-01&to=2027-01-01',
      'pageSize=500',
    ]) {
      expect((await call('GET', 'orgAdmin', `${NOTIFICATIONS}?${bad}`)).statusCode, bad).toBe(400);
    }

    const first = all.data[0];
    if (!first) throw new Error('no notification');
    const one = await call('GET', 'orgAdmin', `${NOTIFICATIONS}/${first.notificationId}`);
    expect(one.statusCode).toBe(200);
    expect(one.body).not.toContain('payload');
    // Another organization sees neither the list nor the record.
    expect(
      (await call('GET', 'portalAdminB', NOTIFICATIONS)).json<Envelope<unknown[]>>().data,
    ).toEqual([]);
    expect(
      (await call('GET', 'portalAdminB', `${NOTIFICATIONS}/${first.notificationId}`)).statusCode,
    ).toBe(404);
    expect((await call('GET', 'orgAdmin', `${NOTIFICATIONS}/${randomUUID()}`)).statusCode).toBe(
      404,
    );
  });

  it('shows a student only their own emails and only the public fields', async () => {
    const own = await call('GET', 'student1', HISTORY);
    expect(own.statusCode).toBe(200);
    expect(own.headers['cache-control']).toBe('private, no-store');
    const items = own.json<Envelope<Record<string, unknown>[]>>().data;
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual([
        'createdAt',
        'eventLabel',
        'eventType',
        'id',
        'sentAt',
        'status',
        'subject',
      ]);
    }
    expect(items.map((item) => item.status).sort()).toEqual(['BOUNCED', 'SENT']);
    expect(own.body).not.toMatch(/provider|failure|Mailbox|reference/i);

    const other = (await call('GET', 'student2', HISTORY)).json<Envelope<{ subject: string }[]>>();
    expect(other.data.map((item) => item.subject)).toEqual(['New wording: Level 1 Exam result']);
    // No parameter selects another student.
    const probed = await call('GET', 'student2', `${HISTORY}?studentId=${userId('student1')}`);
    expect(probed.json<Envelope<unknown[]>>().data).toHaveLength(1);
    expect((await call('GET', 'student2', `${HISTORY}?pageSize=0`)).statusCode).toBe(400);
    // A student cannot open the admin record of their own email.
    const id = String(items[0]?.id);
    expect((await call('GET', 'student1', `${NOTIFICATIONS}/${id}`)).statusCode).toBe(403);
  });

  it('stops new emails when the template is deactivated', async () => {
    const inactive = data<Template>(
      await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, {
        status: 'INACTIVE',
      }),
    );
    expect(inactive).toMatchObject({ status: 'INACTIVE', activeVersion: null });
    expect(await enqueueResult('student2', `after-deactivation-${run}`)).toEqual({
      queued: false,
      reason: 'NO_ACTIVE_TEMPLATE',
    });
    // An earlier version can be made active again.
    const restored = data<Template>(
      await call('PATCH', 'portalAdmin', `${TEMPLATES}/${templateId}/status`, {
        status: 'ACTIVE',
        version: 1,
      }),
    );
    expect(restored).toMatchObject({ status: 'ACTIVE', activeVersion: 1, version: 2 });
  });
});

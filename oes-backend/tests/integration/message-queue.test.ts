import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import type { AuditEvent } from '../../src/observability/audit/audit-event.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import {
  addOutboxEvent,
  buildEnvelope,
  createQueueRuntime,
  type Delivery,
  OutboxRelay,
  processOnce,
  QueueConsumer,
  type QueueHandler,
  type QueueName,
  type QueueRuntime,
  type QueueSettings,
  TransientMessageError,
} from '../../src/queue/index.js';
import { createTestOrganization } from '../helpers/database.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * The message queue (docs/message-queue.md) against PostgreSQL: the wake triggers, the outbox and
 * its relay, the PostgreSQL broker (visibility, stale receipts, duplicates), the consumer's
 * acknowledgement, retry and dead-letter rules, processed-message records, workload isolation,
 * and the dead-letter API. Set TEST_DATABASE_URL to enable.
 *
 * The queues are shared with every suite: tests act only on their own messages, and the probe
 * handler acknowledges anything else (job wake-ups are harmless by design).
 */
const url = process.env.TEST_DATABASE_URL;
const BASE = '/api/v1/admin/queues';
const silent = pino({ level: 'silent' });

describe.skipIf(!url)('message queue (PostgreSQL)', { timeout: 60_000 }, () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let runtime: QueueRuntime;
  let app: TestApp;
  let audits: AuditEvent[];
  let sequence = 0;

  async function createUser(role: Role, organizationId = orgA): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: organizationId,
        school_id: null,
        email: `mq.${run}.${n}@example.com`,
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
    const principal: Principal = {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: { organizationId, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    principals.set(user.id, principal);
    return principal;
  }

  const call = (who: Principal | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who.userId } : {}) },
      payload,
    });

  function settings(queue: QueueName, overrides: Partial<QueueSettings> = {}): QueueSettings {
    const base = runtime.settings.get(queue);
    if (!base) throw new Error(queue);
    return { ...base, ...overrides };
  }

  /** Probe messages: fail (transiently) until delivery `failTimes + 1`. */
  function probeHandler(handled: Map<string, number>): QueueHandler {
    return async (message, context) => {
      if (message.messageType !== 'queue.probe') return;
      const payload = message.payload as { failTimes: number };
      if (context.deliveryCount <= payload.failTimes) {
        throw new TransientMessageError('PROBE_FAILURE', 'planned failure');
      }
      handled.set(message.messageId, context.deliveryCount);
    };
  }

  function consumer(
    queue: QueueName,
    handler: QueueHandler,
    overrides: Partial<QueueSettings> = {},
  ) {
    return new QueueConsumer({
      settings: settings(queue, overrides),
      broker: runtime.broker,
      deadLetters: runtime.deadLetters,
      handler,
      logger: silent,
      metrics: new NoopMetricsRecorder(),
      pollIntervalMs: 20,
    });
  }

  function probe(
    options: { failTimes?: number; organizationId?: string | null; payload?: unknown } = {},
  ) {
    return buildEnvelope({
      messageType: 'queue.probe',
      version: 1,
      source: 'test',
      idempotencyKey: `probe:${randomUUID()}`,
      organizationId: options.organizationId === undefined ? orgA : options.organizationId,
      payload: (options.payload as Record<string, unknown> | undefined) ?? {
        sequence: 1,
        failTimes: options.failTimes ?? 0,
      },
    });
  }

  /** Receives until `messageId` comes up; everything else is put back at once. */
  async function receiveOwn(queue: QueueName, messageId: string, visibilityMs = 30_000) {
    for (let round = 0; round < 50; round += 1) {
      const deliveries = await runtime.broker.receive(queue, 10, visibilityMs);
      let found: Delivery | undefined;
      for (const delivery of deliveries) {
        if (delivery.brokerMessageId === messageId) found = delivery;
        else await runtime.broker.retry(delivery, 0, 'not this test');
      }
      if (found) return found;
      if (deliveries.length === 0) await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error(`message ${messageId} never arrived`);
  }

  const messageRow = (id: string) =>
    database.db.selectFrom('queue_messages').selectAll().where('id', '=', id).executeTakeFirst();
  const deadLetter = (messageId: string) =>
    database.db
      .selectFrom('queue_dead_letters')
      .selectAll()
      .where('message_id', '=', messageId)
      .executeTakeFirst();

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    database = createDatabase(testConfig(env), silent);
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, orgA);
    await createTestOrganization(database.db, orgB);
    runtime = createQueueRuntime(testConfig(env), database.db, new NoopMetricsRecorder());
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
    audits = built.auditSink.events;
  });

  afterAll(async () => {
    // Messages these tests left in the shared queues on purpose (unacknowledged, retried, broken).
    await sql`delete from queue_messages where envelope ->> 'source' = 'test'`.execute(database.db);
    await app.close();
    await database.close();
  });

  // --- outbox and wake triggers -------------------------------------------------------------------

  it('has a wake trigger on every job table bound to a queue', async () => {
    const { rows } = await sql<{ tgname: string }>`
      select tgname from pg_trigger where tgname like '%_queue_wake' order by tgname
    `.execute(database.db);
    expect(rows.map((row) => row.tgname)).toEqual([
      'trg_bulk_student_uploads_queue_wake',
      'trg_email_notifications_queue_wake',
      'trg_exam_evaluation_jobs_queue_wake',
      'trg_financial_report_exports_queue_wake',
      'trg_message_notifications_queue_wake',
      'trg_school_performance_exports_queue_wake',
      'trg_school_report_exports_queue_wake',
    ]);
  });

  it('writes job.available when a row becomes ready or its retry time moves, and only then', async () => {
    const table = `queue_wake_probe_${run}`;
    await sql`
      create table ${sql.table(table)} (
        id uuid primary key, organization_id uuid, status text, next_attempt_at timestamptz
      )
    `.execute(database.db);
    await sql`
      create trigger trg_probe after insert or update of status, next_attempt_at
      on ${sql.table(table)} for each row
      execute function queue_outbox_wake('notifications', 'QUEUED', 'next_attempt_at')
    `.execute(database.db);
    const events = (id: string) =>
      sql<{ queue: string; message_type: string; payload: unknown; available_at: Date }>`
        select queue, message_type, payload, available_at from outbox_events
        where payload ->> 'jobId' = ${id} order by created_at
      `
        .execute(database.db)
        .then((result) => result.rows);
    try {
      const ready = randomUUID();
      const draft = randomUUID();
      await sql`
        insert into ${sql.table(table)} values (${ready}, ${orgA}, 'QUEUED', now()),
                                               (${draft}, ${orgA}, 'DRAFT', now())
      `.execute(database.db);
      expect(await events(ready)).toMatchObject([
        {
          queue: 'notifications',
          message_type: 'job.available',
          payload: { source: table, jobId: ready },
        },
      ]);
      expect(await events(draft)).toEqual([]);

      // Same status, same due time: nothing. A later retry time: a second, delayed event.
      await sql`update ${sql.table(table)} set status = 'QUEUED' where id = ${ready}`.execute(
        database.db,
      );
      expect(await events(ready)).toHaveLength(1);
      await sql`
        update ${sql.table(table)} set next_attempt_at = now() + interval '10 minutes'
        where id = ${ready}
      `.execute(database.db);
      const [, delayed] = await events(ready);
      expect(delayed?.available_at.getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);

      // Moving to the ready status wakes; a rolled back change leaves no event.
      await expect(
        withTransaction(database.db, async (trx) => {
          await sql`update ${sql.table(table)} set status = 'QUEUED' where id = ${draft}`.execute(
            trx,
          );
          throw new Error('roll back');
        }),
      ).rejects.toThrow('roll back');
      expect(await events(draft)).toEqual([]);
      await sql`update ${sql.table(table)} set status = 'QUEUED' where id = ${draft}`.execute(
        database.db,
      );
      expect(await events(draft)).toHaveLength(1);
    } finally {
      await sql`drop table ${sql.table(table)}`.execute(database.db);
    }
  });

  it('commits an outbox event only with its transaction, once per idempotency key', async () => {
    const key = `test:${randomUUID()}`;
    const event = {
      queue: 'reports' as const,
      messageType: 'queue.probe',
      version: 1,
      source: 'test',
      idempotencyKey: key,
      organizationId: orgA,
      payload: { sequence: 1, failTimes: 0 },
    };
    await expect(
      withTransaction(database.db, async (trx) => {
        await addOutboxEvent(trx, event);
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    const count = () =>
      database.db
        .selectFrom('outbox_events')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('idempotency_key', '=', key)
        .executeTakeFirstOrThrow()
        .then((row) => Number(row.n));
    expect(await count()).toBe(0);
    expect(await withTransaction(database.db, (trx) => addOutboxEvent(trx, event))).toBe(true);
    expect(await withTransaction(database.db, (trx) => addOutboxEvent(trx, event))).toBe(false);
    expect(await count()).toBe(1);
  });

  it('relays outbox events to the broker, marks them published, and stores a re-publish once', async () => {
    const key = `test:${randomUUID()}`;
    await addOutboxEvent(database.db, {
      queue: 'reports',
      messageType: 'queue.probe',
      version: 1,
      source: 'test',
      idempotencyKey: key,
      organizationId: orgA,
      correlationId: 'corr-relay-test',
      payload: { sequence: 7, failTimes: 0 },
    });
    const relay = new OutboxRelay(database.db, runtime.publisher, silent, 500);
    while (await relay.runOnce()) {
      /* drain */
    }
    const outbox = await database.db
      .selectFrom('outbox_events')
      .selectAll()
      .where('idempotency_key', '=', key)
      .executeTakeFirstOrThrow();
    expect(outbox).toMatchObject({ status: 'PUBLISHED', attempts: 1, last_error: null });
    const message = await messageRow(outbox.id);
    expect(message?.queue).toBe('reports');
    expect(message?.envelope).toMatchObject({
      messageId: outbox.id,
      messageType: 'queue.probe',
      version: 1,
      correlationId: 'corr-relay-test',
      idempotencyKey: key,
      organizationId: orgA,
      payload: { sequence: 7, failTimes: 0 },
    });

    // A relay that crashed before marking it publishes it again: still one message.
    await database.db
      .updateTable('outbox_events')
      .set({ status: 'PENDING' })
      .where('id', '=', outbox.id)
      .execute();
    while (await relay.runOnce()) {
      /* drain */
    }
    const copies = await database.db
      .selectFrom('queue_messages')
      .select('id')
      .where('id', '=', outbox.id)
      .execute();
    expect(copies).toHaveLength(1);
  });

  it('keeps an event pending, with backoff, while the broker refuses it', async () => {
    const key = `test:${randomUUID()}`;
    await addOutboxEvent(database.db, {
      queue: 'reports',
      messageType: 'queue.probe',
      version: 1,
      source: 'test',
      idempotencyKey: key,
      organizationId: orgA,
      payload: { sequence: 1, failTimes: 0 },
    });
    const down = createQueueRuntime(testConfig(), database.db, new NoopMetricsRecorder(), {
      ...runtime.broker,
      provider: 'postgres',
      publish: () => Promise.reject(new Error('broker unavailable')),
    });
    const relay = new OutboxRelay(database.db, down.publisher, silent, 500);
    while (await relay.runOnce()) {
      /* drain */
    }
    const outbox = await database.db
      .selectFrom('outbox_events')
      .selectAll()
      .where('idempotency_key', '=', key)
      .executeTakeFirstOrThrow();
    expect(outbox.status).toBe('PENDING');
    expect(outbox.attempts).toBe(1);
    expect(outbox.last_error).toBe('broker unavailable');
    expect(outbox.available_at.getTime()).toBeGreaterThan(Date.now());
    expect(await messageRow(outbox.id)).toBeUndefined();
  });

  // --- broker and consumer ------------------------------------------------------------------------

  it('hides a received message until its visibility ends, and ignores a stale receipt', async () => {
    const message = probe();
    await runtime.publisher.publish('reports', message);
    await runtime.publisher.publish('reports', message); // duplicate publish: stored once
    const first = await receiveOwn('reports', message.messageId, 300);
    expect(first.deliveryCount).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const second = await receiveOwn('reports', message.messageId);
    expect(second.deliveryCount).toBe(2);
    await runtime.broker.ack(first); // the first receipt is stale now
    expect(await messageRow(message.messageId)).toBeDefined();
    await runtime.broker.ack(second);
    expect(await messageRow(message.messageId)).toBeUndefined();
  });

  it('acknowledges only after the handler succeeded, retrying a transient failure', async () => {
    const handled = new Map<string, number>();
    const worker = consumer('reports', probeHandler(handled), {
      retry: { maxAttempts: 5, delaysSeconds: [0], backoffEnabled: true },
    });
    const message = probe({ failTimes: 2 });
    await runtime.publisher.publish('reports', message);

    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('retried');
    expect((await messageRow(message.messageId))?.last_error).toContain('PROBE_FAILURE');
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('retried');
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('acked');
    expect(handled.get(message.messageId)).toBe(3);
    expect(await messageRow(message.messageId)).toBeUndefined();
    expect(await deadLetter(message.messageId)).toBeUndefined();
  });

  it('waits the backoff delay before the next attempt', async () => {
    const worker = consumer('reports', probeHandler(new Map()));
    const message = probe({ failTimes: 1 });
    await runtime.publisher.publish('reports', message);
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('retried');
    const row = await messageRow(message.messageId);
    // Attempt 2 waits 5 seconds (the retry table).
    expect(row?.available_at.getTime()).toBeGreaterThan(Date.now() + 3_000);
    expect(row?.locked_until).toBeNull();
  });

  it('dead-letters a message whose attempts are used up, with its diagnostics', async () => {
    const worker = consumer('reports', probeHandler(new Map()), {
      retry: { maxAttempts: 2, delaysSeconds: [0], backoffEnabled: true },
    });
    const message = { ...probe({ failTimes: 9 }), correlationId: 'corr-exhausted' };
    await runtime.publisher.publish('reports', message);
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('retried');
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe(
      'dead_lettered',
    );
    expect(await messageRow(message.messageId)).toBeUndefined();
    expect(await deadLetter(message.messageId)).toMatchObject({
      queue: 'reports',
      message_type: 'queue.probe',
      message_version: 1,
      organization_id: orgA,
      correlation_id: 'corr-exhausted',
      idempotency_key: message.idempotencyKey,
      reason: 'RETRIES_EXHAUSTED',
      error_code: 'PROBE_FAILURE',
      delivery_count: 2,
      status: 'OPEN',
    });
  });

  it('dead-letters an invalid or unsupported message on the first delivery, never retrying it', async () => {
    const worker = consumer('reports', probeHandler(new Map()));
    const invalid = probe({ payload: { sequence: 'one' } });
    const unsupported = { ...probe(), version: 99 };
    // Bypasses the publisher's own checks, as a foreign producer would.
    await runtime.broker.publish('reports', invalid);
    await runtime.broker.publish('reports', unsupported);
    expect(await worker.handle(await receiveOwn('reports', invalid.messageId))).toBe(
      'dead_lettered',
    );
    expect(await worker.handle(await receiveOwn('reports', unsupported.messageId))).toBe(
      'dead_lettered',
    );
    expect(await deadLetter(invalid.messageId)).toMatchObject({
      reason: 'PERMANENT',
      error_code: 'INVALID_PAYLOAD',
      delivery_count: 1,
    });
    expect(await deadLetter(unsupported.messageId)).toMatchObject({
      reason: 'PERMANENT',
      error_code: 'UNSUPPORTED_MESSAGE_VERSION',
    });
  });

  it('keeps a message in the broker when its dead letter cannot be written', async () => {
    const worker = new QueueConsumer({
      settings: settings('reports'),
      broker: runtime.broker,
      deadLetters: {
        record: () => Promise.reject(new Error('database unavailable')),
      } as unknown as QueueRuntime['deadLetters'],
      handler: probeHandler(new Map()),
      logger: silent,
      metrics: new NoopMetricsRecorder(),
      pollIntervalMs: 20,
    });
    const message = probe({ payload: { sequence: 'bad' } });
    await runtime.broker.publish('reports', message);
    expect(await worker.handle(await receiveOwn('reports', message.messageId))).toBe('abandoned');
    expect(await messageRow(message.messageId)).toBeDefined();
    expect(await deadLetter(message.messageId)).toBeUndefined();
  });

  it('refuses to publish a payload with secret-looking keys or an unregistered type', async () => {
    await expect(
      runtime.publisher.publish(
        'reports',
        probe({ payload: { sequence: 1, failTimes: 0, password: 'x' } }),
      ),
    ).rejects.toThrow();
    await expect(
      runtime.publisher.publish('reports', { ...probe(), messageType: 'exam.unknown' }),
    ).rejects.toThrow();
  });

  it('applies a processed-message record and its work together, once', async () => {
    const record = {
      consumer: 'test',
      idempotencyKey: `k:${randomUUID()}`,
      messageId: randomUUID(),
    };
    let applied = 0;
    await expect(
      processOnce(database.db, record, () => Promise.reject(new Error('work failed'))),
    ).rejects.toThrow('work failed');
    const first = await processOnce(database.db, record, async () => {
      applied += 1;
      return 'done';
    });
    const second = await processOnce(database.db, record, async () => {
      applied += 1;
      return 'again';
    });
    expect(first).toEqual({ applied: true, result: 'done' });
    expect(second).toEqual({ applied: false });
    expect(applied).toBe(1);
  });

  it('keeps exam evaluation moving while the reports pool is saturated', async () => {
    const slowDone = new Set<string>();
    const fastDone = new Map<string, number>();
    const reports = consumer(
      'reports',
      async (message) => {
        if (message.messageType !== 'queue.probe') return;
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        slowDone.add(message.messageId);
      },
      { concurrency: 1 },
    );
    const evaluation = consumer(
      'exam.evaluation',
      async (message) => {
        if (message.messageType === 'queue.probe') fastDone.set(message.messageId, Date.now());
      },
      { concurrency: 1 },
    );
    const slow = Array.from({ length: 4 }, () => probe());
    const fast = Array.from({ length: 5 }, () => probe());
    for (const message of slow) await runtime.publisher.publish('reports', message);
    const startedAt = Date.now();
    for (const message of fast) await runtime.publisher.publish('exam.evaluation', message);
    reports.start();
    evaluation.start();
    try {
      for (let i = 0; i < 100 && fastDone.size < fast.length; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect([...fastDone.keys()].sort()).toEqual(fast.map((m) => m.messageId).sort());
      expect(Math.max(...fastDone.values()) - startedAt).toBeLessThan(1_500);
      // The reports backlog was still being worked through.
      expect(slowDone.size).toBeLessThan(slow.length);
    } finally {
      await Promise.all([reports.stop(), evaluation.stop()]);
    }
    // stop() waited for the message in hand.
    expect(slowDone.size).toBeGreaterThan(0);
  });

  // --- operations API -----------------------------------------------------------------------------

  it('shows queue health and the organization\x27s dead letters, and replays one with an audit', async () => {
    const admin = await createUser(ROLES.ORGANIZATION_ADMIN);
    const other = await createUser(ROLES.ORGANIZATION_ADMIN, orgB);
    const portal = await createUser(ROLES.PORTAL_ADMIN);

    // One replayable dead letter (attempts used up) and one that is not (invalid payload).
    const worker = consumer('reports', probeHandler(new Map()), {
      retry: { maxAttempts: 1, delaysSeconds: [0], backoffEnabled: true },
    });
    const exhausted = probe({ failTimes: 9 });
    const invalid = probe({ payload: { sequence: -1 } });
    await runtime.publisher.publish('reports', exhausted);
    await runtime.broker.publish('reports', invalid);
    await worker.handle(await receiveOwn('reports', exhausted.messageId));
    await worker.handle(await receiveOwn('reports', invalid.messageId));
    const exhaustedRow = await deadLetter(exhausted.messageId);
    const invalidRow = await deadLetter(invalid.messageId);
    if (!exhaustedRow || !invalidRow) throw new Error('dead letters missing');

    expect((await call(null, 'GET', BASE)).statusCode).toBe(401);
    expect((await call(portal, 'GET', BASE)).statusCode).toBe(403);
    const overview = await call(admin, 'GET', BASE);
    expect(overview.statusCode).toBe(200);
    const body = overview.json<{
      data: {
        provider: string;
        brokerHealthy: boolean;
        queues: { name: string; deadLetterQueue: string; deadLetters: { open: number } }[];
      };
    }>().data;
    expect(body.provider).toBe('postgres');
    expect(body.brokerHealthy).toBe(true);
    const reportsQueue = body.queues.find((queue) => queue.name === 'reports');
    expect(reportsQueue?.deadLetterQueue).toBe('reports.dlq');
    expect(reportsQueue?.deadLetters.open).toBeGreaterThanOrEqual(2);

    const list = await call(admin, 'GET', `${BASE}/dead-letters?queue=reports&pageSize=100`);
    expect(list.statusCode).toBe(200);
    const ids = list.json<{ data: { id: string }[] }>().data.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([exhaustedRow.id, invalidRow.id]));
    const otherList = await call(other, 'GET', `${BASE}/dead-letters?pageSize=100`);
    expect(otherList.json<{ data: { id: string }[] }>().data.map((item) => item.id)).not.toContain(
      exhaustedRow.id,
    );
    expect((await call(other, 'GET', `${BASE}/dead-letters/${exhaustedRow.id}`)).statusCode).toBe(
      404,
    );

    const detail = await call(admin, 'GET', `${BASE}/dead-letters/${exhaustedRow.id}`);
    expect(detail.json<{ data: unknown }>().data).toMatchObject({
      reason: 'RETRIES_EXHAUSTED',
      errorCode: 'PROBE_FAILURE',
      allowedActions: ['REPLAY', 'RESOLVE'],
      envelope: { messageId: exhausted.messageId },
    });

    const reason = { reason: 'Provider outage is over' };
    const replayPath = `${BASE}/dead-letters/${exhaustedRow.id}/replay`;
    expect((await call(admin, 'POST', replayPath, { reason: 'no' })).statusCode).toBe(400);
    expect((await call(other, 'POST', replayPath, reason)).statusCode).toBe(404);
    const replayed = await call(admin, 'POST', replayPath, reason);
    expect(replayed.statusCode).toBe(200);
    const replay = replayed.json<{ data: { status: string; replayMessageId: string } }>().data;
    expect(replay.status).toBe('REPLAYED');
    const republished = await messageRow(replay.replayMessageId);
    expect(republished?.envelope).toMatchObject({
      messageId: replay.replayMessageId,
      idempotencyKey: exhausted.idempotencyKey,
      correlationId: exhausted.correlationId,
    });
    expect((await call(admin, 'POST', replayPath, reason)).statusCode).toBe(409);
    expect(audits.find((event) => event.action === 'queues.dead-letter.replayed')).toMatchObject({
      outcome: 'success',
      resource: { type: 'queue-dead-letter', id: exhaustedRow.id },
    });

    const invalidPath = `${BASE}/dead-letters/${invalidRow.id}`;
    const refused = await call(admin, 'POST', `${invalidPath}/replay`, reason);
    expect(refused.statusCode).toBe(422);
    expect(refused.json<{ error: { code: string } }>().error.code).toBe(
      'DEAD_LETTER_NOT_REPLAYABLE',
    );
    const resolved = await call(admin, 'POST', `${invalidPath}/resolve`, {
      reason: 'Malformed probe, nothing to redo',
    });
    expect(
      resolved.json<{ data: { status: string; allowedActions: string[] } }>().data,
    ).toMatchObject({ status: 'RESOLVED', allowedActions: [] });
    expect(audits.some((event) => event.action === 'queues.dead-letter.resolved')).toBe(true);
  });
});

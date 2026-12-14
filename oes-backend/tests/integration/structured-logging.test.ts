import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { AppError } from '../../src/common/errors/app-error.js';
import { ok } from '../../src/common/http/response.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { logLevelControllerFor } from '../../src/observability/log-level.js';
import { createLogger } from '../../src/observability/logger.js';
import { NoopMetricsRecorder } from '../../src/observability/metrics.js';
import { runWithCorrelation } from '../../src/observability/request-context.js';
import {
  addOutboxEvent,
  buildEnvelope,
  createQueueRuntime,
  OutboxRelay,
  QueueConsumer,
  type QueueRuntime,
} from '../../src/queue/index.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * Centralized structured logging (docs/structured-logging-api.md): correlation and request ids on
 * the wire, the lines the request and error middleware write, the sanitizer on browser entries,
 * the runtime log level, and the correlation id travelling through the outbox, the broker and the
 * worker. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
type Line = Record<string, unknown>;

describe.skipIf(!url)('structured logging (PostgreSQL)', { timeout: 60_000 }, () => {
  const lines: Line[] = [];
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let runtime: QueueRuntime;
  let app: TestApp;
  let auditActions: string[];
  let env: Record<string, string>;
  let logger: ReturnType<typeof createLogger>;

  const principalFor = (
    role: keyof typeof ROLES,
    userId = `usr_${role.toLowerCase()}`,
  ): Principal => {
    const roleCode = ROLES[role];
    const principal: Principal = {
      userId,
      sessionId: randomUUID(),
      roles: [roleCode],
      permissions: permissionsForRole(roleCode),
      tenant: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    principals.set(userId, principal);
    return principal;
  };

  const call = (
    method: string,
    path: string,
    options: { who?: Principal; headers?: Record<string, string>; payload?: unknown } = {},
  ) =>
    app.inject({
      method,
      url: path,
      headers: {
        origin: ALLOWED_ORIGIN,
        ...(options.who ? { 'x-test-user': options.who.userId } : {}),
        ...options.headers,
      },
      payload: options.payload,
    });

  const completed = (route: string) =>
    lines.filter((line) => line.message === 'API request completed' && line.route === route);

  beforeAll(async () => {
    env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0', LOG_LEVEL: 'debug' };
    const config = testConfig(env);
    logger = createLogger(config, {
      write(chunk: string) {
        lines.push(JSON.parse(chunk) as Line);
      },
    });
    database = createDatabase(config, pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    runtime = createQueueRuntime(config, database.db, new NoopMetricsRecorder());
    principalFor('STUDENT');
    principalFor('PORTAL_ADMIN');
    principalFor('ORGANIZATION_ADMIN');
    const built = await buildTestApp({
      env,
      logger: () => logger,
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
      routes: (api) => {
        api.api.get('/probe/attempts/:attemptId', { preHandler: requireAuth }, (request) => {
          request.log.info('inside the handler');
          return ok({ attemptId: request.params.attemptId });
        });
        api.api.get('/probe/boom', () => {
          throw new Error('database exploded for Bearer abcdefgh12345678');
        });
        api.api.get('/probe/refused', { preHandler: requireAuth }, () => {
          throw new AppError('FORBIDDEN');
        });
      },
    });
    app = built.app;
    auditActions = built.auditSink.events.map((event) => event.action);
    built.auditSink.events.length = 0;
    auditActions = [];
    // The audit sink is a live array: read it again when needed.
    (app as unknown as { sink: typeof built.auditSink }).sink = built.auditSink;
  });

  afterAll(async () => {
    await sql`delete from queue_messages where envelope ->> 'source' = 'structured-logging-test'`.execute(
      database.db,
    );
    await app.close();
    await database.close();
  });

  beforeEach(() => {
    lines.length = 0;
  });

  // --- ids on the wire ----------------------------------------------------------------------------

  it('echoes a valid X-Correlation-ID and gives every request its own request id', async () => {
    const first = await call('GET', '/health/live', {
      headers: { 'x-correlation-id': 'cor_01JXYZ123' },
    });
    const second = await call('GET', '/health/live', {
      headers: { 'x-correlation-id': 'cor_01JXYZ123' },
    });
    expect(first.headers['x-correlation-id']).toBe('cor_01JXYZ123');
    expect(second.headers['x-correlation-id']).toBe('cor_01JXYZ123');
    expect(first.headers['x-request-id']).toMatch(/^req_/);
    expect(second.headers['x-request-id']).toMatch(/^req_/);
    expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
  });

  it('replaces a missing or malformed correlation id', async () => {
    const missing = await call('GET', '/health/live');
    expect(missing.headers['x-correlation-id']).toMatch(/^cor_[0-9a-hjkmnp-tv-z]{26}$/);
    const malformed = await call('GET', '/health/live', {
      headers: { 'x-correlation-id': 'bad id <script>; Injected=1' },
    });
    expect(malformed.headers['x-correlation-id']).toMatch(/^cor_/);
    expect(String(malformed.headers['x-correlation-id'])).not.toContain('Injected');
  });

  it('exposes both ids to the browser (CORS)', async () => {
    const response = await call('OPTIONS', '/api/v1/client-logs', {
      headers: {
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-correlation-id,content-type',
      },
    });
    expect(String(response.headers['access-control-allow-headers']).toLowerCase()).toContain(
      'x-correlation-id',
    );
    const real = await call('GET', '/health/live');
    expect(String(real.headers['access-control-expose-headers']).toLowerCase()).toContain(
      'x-correlation-id',
    );
  });

  it('puts the correlation id and request id in the error body, never a stack', async () => {
    const response = await call('GET', '/probe/boom', {
      headers: { 'x-correlation-id': 'cor_errorcase1' },
    });
    expect(response.statusCode).toBe(500);
    const { error } = response.json<{
      error: { code: string; correlationId: string; requestId: string };
    }>();
    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', correlationId: 'cor_errorcase1' });
    expect(error.requestId).toBe(response.headers['x-request-id']);
    expect(response.body).not.toMatch(/exploded|stack| at /);
  });

  // --- the lines the middleware write ---------------------------------------------------------------

  it('logs one request line with the route template, ids, status and duration', async () => {
    const who = principals.get('usr_student') as Principal;
    const attemptId = randomUUID();
    const response = await call('GET', `/probe/attempts/${attemptId}?secret=1&token=abc`, {
      who,
      headers: { 'x-correlation-id': 'cor_requestline' },
    });
    expect(response.statusCode).toBe(200);
    const [line] = lines.filter((entry) => entry.message === 'API request completed');
    expect(line).toMatchObject({
      level: 'INFO',
      correlationId: 'cor_requestline',
      requestId: response.headers['x-request-id'],
      method: 'GET',
      route: '/probe/attempts/:attemptId',
      statusCode: 200,
      attemptId,
      userId: who.userId,
      role: 'STUDENT',
    });
    expect(typeof line?.durationMs).toBe('number');
    expect(JSON.stringify(lines)).not.toContain('token=abc');
    expect(JSON.stringify(line)).not.toContain(`/probe/attempts/${attemptId}`);
    const inside = lines.find((entry) => entry.message === 'inside the handler');
    expect(inside).toMatchObject({ correlationId: 'cor_requestline', attemptId });
  });

  it('logs a 5xx as an ERROR line with the error type, code and sanitized message', async () => {
    await call('GET', '/probe/boom', { headers: { 'x-correlation-id': 'cor_boomline01' } });
    const error = lines.find((entry) => entry.message === 'request failed');
    expect(error).toMatchObject({
      level: 'ERROR',
      correlationId: 'cor_boomline01',
      route: '/probe/boom',
      statusCode: 500,
      errorCode: 'INTERNAL_ERROR',
      errorType: 'Error',
    });
    expect(JSON.stringify(error)).not.toContain('abcdefgh12345678');
    expect((error?.err as { stack?: string }).stack).toBeDefined();
    const request = completed('/probe/boom')[0];
    expect(request).toMatchObject({ statusCode: 500, level: 'INFO' });
  });

  it('logs client errors as INFO and a permission denial as an authz event', async () => {
    const who = principals.get('usr_student') as Principal;
    const response = await call('GET', '/probe/refused', { who });
    expect(response.statusCode).toBe(403);
    expect(lines.find((entry) => entry.message === 'request rejected')).toMatchObject({
      level: 'INFO',
      errorCode: 'FORBIDDEN',
      statusCode: 403,
    });
    expect(lines.find((entry) => entry.operation === 'authz.denied')).toMatchObject({
      level: 'WARN',
      userId: who.userId,
    });
  });

  it('names the operation of the important routes', async () => {
    await call('POST', '/api/v1/auth/login', {
      payload: { identifier: 'nobody@example.com', password: 'wrong-password-1' },
    });
    const request = lines.find(
      (entry) => entry.message === 'API request completed' && entry.operation === 'auth.login',
    );
    expect(request).toBeDefined();
    expect(JSON.stringify(lines)).not.toContain('wrong-password-1');
    expect(JSON.stringify(lines)).not.toContain('nobody@example.com');
    expect(lines.find((entry) => entry.operation === 'auth.login.failed')).toMatchObject({
      level: 'WARN',
    });
  });

  // --- browser entries ------------------------------------------------------------------------------

  it('re-logs browser entries as oes-frontend, sanitized, under the browser correlation id', async () => {
    const response = await call('POST', '/api/v1/client-logs', {
      payload: {
        entries: [
          {
            level: 'error',
            message: 'Answer sync failed for Bearer abcdefgh12345678',
            correlationId: 'cor_browserflow',
            operation: 'exam.answers.sync',
            errorCode: 'NETWORK_ERROR',
            attemptId: 'att_42',
            route: '/app/student/exam/att_42?token=zzz',
            details: { retry: 3, accessToken: 'tok-123456', note: 'jane@school.org' },
          },
        ],
      },
    });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ data: { accepted: 1 } });
    const line = lines.find((entry) => entry.source === 'browser');
    expect(line).toMatchObject({
      level: 'ERROR',
      service: 'oes-frontend',
      correlationId: 'cor_browserflow',
      operation: 'exam.answers.sync',
      errorCode: 'NETWORK_ERROR',
      attemptId: 'att_42',
      route: '/app/student/exam/att_42',
    });
    const dump = JSON.stringify(line);
    expect(dump).not.toContain('abcdefgh12345678');
    expect(dump).not.toContain('tok-123456');
    expect(dump).not.toContain('zzz');
    expect(dump).not.toContain('jane@school.org');
  });

  it('validates browser batches strictly', async () => {
    const unknown = await call('POST', '/api/v1/client-logs', {
      payload: { entries: [{ level: 'error', message: 'x', extra: 1 }] },
    });
    expect(unknown.statusCode).toBe(400);
    const badLevel = await call('POST', '/api/v1/client-logs', {
      payload: { entries: [{ level: 'fatal', message: 'x' }] },
    });
    expect(badLevel.statusCode).toBe(400);
    const empty = await call('POST', '/api/v1/client-logs', { payload: { entries: [] } });
    expect(empty.statusCode).toBe(400);
    const tooMany = await call('POST', '/api/v1/client-logs', {
      payload: { entries: Array.from({ length: 21 }, () => ({ level: 'warn', message: 'x' })) },
    });
    expect(tooMany.statusCode).toBe(400);
  });

  // --- the runtime log level ------------------------------------------------------------------------

  it('lets only the portal admin read and change the level, and audits the change', async () => {
    const path = '/api/v1/admin/system/log-level';
    expect((await call('GET', path)).statusCode).toBe(401);
    expect(
      (await call('GET', path, { who: principals.get('usr_student') as Principal })).statusCode,
    ).toBe(403);
    expect(
      (
        await call('PUT', path, {
          who: principals.get('usr_organization_admin') as Principal,
          payload: { level: 'debug' },
        })
      ).statusCode,
    ).toBe(403);

    const admin = principals.get('usr_portal_admin') as Principal;
    const controller = logLevelControllerFor(logger);
    const before = await call('GET', path, { who: admin });
    expect(before.json<{ data: { level: string } }>().data.level).toBe('debug');
    const changed = await call('PUT', path, {
      who: admin,
      payload: { level: 'warn', expiresInMinutes: 5 },
    });
    expect(changed.statusCode).toBe(200);
    const body = changed.json<{
      data: { level: string; defaultLevel: string; expiresAt: string };
    }>();
    expect(body.data).toMatchObject({ level: 'warn', defaultLevel: 'debug' });
    expect(Date.parse(body.data.expiresAt)).toBeGreaterThan(Date.now());
    expect(logger.level).toBe('warn');
    expect(
      (await call('PUT', path, { who: admin, payload: { level: 'debug', expiresInMinutes: 61 } }))
        .statusCode,
    ).toBe(400);
    expect((await call('PUT', path, { who: admin, payload: { level: 'trace' } })).statusCode).toBe(
      400,
    );
    controller.reset();
    expect(logger.level).toBe('debug');
    const sink = (app as unknown as { sink: { events: { action: string }[] } }).sink;
    expect(sink.events.map((event) => event.action)).toContain('logging.level.changed');
    auditActions = sink.events.map((event) => event.action);
    expect(auditActions).toContain('logging.level.changed');
  });

  // --- queue and worker -----------------------------------------------------------------------------

  it('carries the correlation id through the outbox, the broker and the worker', async () => {
    const idempotencyKey = `structured-logging:${randomUUID()}`;
    await runWithCorrelation(
      { correlationId: 'cor_queueflow01', requestId: 'req_queueflow01' },
      () =>
        withTransaction(database.db, (trx) =>
          addOutboxEvent(trx, {
            queue: 'notifications',
            messageType: 'queue.probe',
            version: 1,
            source: 'structured-logging-test',
            idempotencyKey,
            organizationId: null,
            payload: { sequence: 1, failTimes: 0 },
          }),
        ),
    );
    const row = await sql<{ correlation_id: string; request_id: string; id: string }>`
      select id, correlation_id, request_id from outbox_events where idempotency_key = ${idempotencyKey}
    `.execute(database.db);
    expect(row.rows[0]).toMatchObject({
      correlation_id: 'cor_queueflow01',
      request_id: 'req_queueflow01',
    });
    const messageId = row.rows[0]?.id as string;

    // The outbox is shared with the other suites: relay until this event has been published.
    const relay = new OutboxRelay(database.db, runtime.publisher, logger, 1_000);
    for (let round = 0; round < 20 && (await relay.runOnce()); round += 1) {
      // keep draining
    }
    const stored = await sql<{ envelope: { correlationId: string; requestId: string } }>`
      select envelope from queue_messages where id = ${messageId}
    `.execute(database.db);
    expect(stored.rows[0]?.envelope).toMatchObject({
      correlationId: 'cor_queueflow01',
      requestId: 'req_queueflow01',
    });

    const consumer = new QueueConsumer({
      settings: runtime.settings.get('notifications') as never,
      broker: runtime.broker,
      deadLetters: runtime.deadLetters,
      handler: (message) => {
        logger.info({ handled: message.messageId }, 'business work for the message');
        return Promise.resolve();
      },
      logger,
      metrics: new NoopMetricsRecorder(),
      pollIntervalMs: 20,
    });
    let delivery;
    for (let round = 0; round < 50 && !delivery; round += 1) {
      const received = await runtime.broker.receive('notifications', 10, 30_000);
      delivery = received.find((item) => item.brokerMessageId === messageId);
      for (const other of received) {
        if (other !== delivery) await runtime.broker.retry(other, 0, 'not this test');
      }
    }
    if (!delivery) throw new Error('message never arrived');
    lines.length = 0;
    expect(await consumer.handle(delivery)).toBe('acked');
    const mine = lines.filter((entry) => entry.correlationId === 'cor_queueflow01');
    expect(mine.map((entry) => entry.message)).toEqual([
      'message received',
      'processing started',
      'business work for the message',
      'processing completed',
    ]);
    expect(mine[0]).toMatchObject({
      service: 'notifications-worker',
      queueName: 'notifications',
      messageId,
      retryCount: 0,
      requestId: 'req_queueflow01',
    });
    expect(mine[3]).toMatchObject({ durationMs: expect.any(Number) as number });
  });

  it('stamps events written by the job-table trigger with the transaction correlation id', async () => {
    const table = `log_corr_probe_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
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
    try {
      const inside = randomUUID();
      const outside = randomUUID();
      await runWithCorrelation(
        { correlationId: 'cor_triggerflow', requestId: 'req_triggerflow' },
        () =>
          withTransaction(database.db, async (trx) => {
            await sql`insert into ${sql.table(table)} values (${inside}, null, 'QUEUED', now())`.execute(
              trx,
            );
          }),
      );
      await sql`insert into ${sql.table(table)} values (${outside}, null, 'QUEUED', now())`.execute(
        database.db,
      );
      const events = await sql<{
        job: string;
        correlation_id: string | null;
        request_id: string | null;
      }>`
        select payload ->> 'jobId' as job, correlation_id, request_id from outbox_events
        where payload ->> 'source' = ${table}
      `.execute(database.db);
      const byJob = new Map(events.rows.map((event) => [event.job, event]));
      expect(byJob.get(inside)).toMatchObject({
        correlation_id: 'cor_triggerflow',
        request_id: 'req_triggerflow',
      });
      expect(byJob.get(outside)).toMatchObject({ correlation_id: null, request_id: null });
    } finally {
      await sql`drop table ${sql.table(table)}`.execute(database.db);
    }
  });

  it('builds envelopes inside an operation with that operation correlation id', () => {
    const envelope = runWithCorrelation(
      { correlationId: 'cor_envelope001', requestId: 'req_envelope001' },
      () =>
        buildEnvelope({
          messageType: 'queue.probe',
          version: 1,
          source: 'structured-logging-test',
          idempotencyKey: 'k',
          organizationId: null,
          payload: { sequence: 1, failTimes: 0 },
        }),
    );
    expect(envelope).toMatchObject({
      correlationId: 'cor_envelope001',
      requestId: 'req_envelope001',
    });
    const outside = buildEnvelope({
      messageType: 'queue.probe',
      version: 1,
      source: 'structured-logging-test',
      idempotencyKey: 'k2',
      organizationId: null,
      payload: { sequence: 1, failTimes: 0 },
    });
    expect(outside.correlationId).toBe(outside.messageId);
    expect(outside.requestId).toBeUndefined();
  });
});

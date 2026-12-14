import { randomUUID } from 'node:crypto';

import { SpanKind, trace } from '@opentelemetry/api';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { sql } from 'kysely';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { disabledCacheService } from '../../src/common/cache/index.js';
import { ROLES } from '../../src/common/constants/roles.js';
import { ok } from '../../src/common/http/response.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { withTransaction } from '../../src/database/transaction.js';
import { createHttpClient } from '../../src/integrations/http/http-client.js';
import { createIntegrations } from '../../src/integrations/index.js';
import { requireAuth } from '../../src/middleware/auth.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import {
  instrumentExamAttempts,
  instrumentExamMonitoring,
  instrumentExamRunner,
} from '../../src/observability/exam-instrumentation.js';
import { createLogger } from '../../src/observability/logger.js';
import { setMetrics } from '../../src/observability/metrics.js';
import { PrometheusMetricsRecorder } from '../../src/observability/prometheus-metrics.js';
import { runWithCorrelation } from '../../src/observability/request-context.js';
import {
  countActiveSessions,
  registerRuntimeCollectors,
} from '../../src/observability/runtime-collectors.js';
import { injectTraceContext, withSpan } from '../../src/observability/tracing.js';
import { startTracing, type TracingHandle } from '../../src/observability/tracing-sdk.js';
import {
  addOutboxEvent,
  createQueueRuntime,
  OutboxRelay,
  QueueConsumer,
  type QueueRuntime,
} from '../../src/queue/index.js';
import { createTestOrganization } from '../helpers/database.js';
import { ALLOWED_ORIGIN, buildTestApp, type TestApp, testConfig } from '../helpers/test-app.js';

/**
 * APM, metrics and distributed tracing (docs/apm-tracing-metrics-api.md) against PostgreSQL: the
 * protected /metrics endpoint, RED metrics by route template, server spans that continue a W3C
 * traceparent, database and provider spans, active exam sessions from server state, trace context
 * through the outbox, the broker and the worker, and the browser telemetry endpoint.
 * Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const TOKEN = 'metrics-test-token-0123456789abcdefghij';
type Line = Record<string, unknown>;

describe.skipIf(!url)('APM observability (PostgreSQL)', { timeout: 60_000 }, () => {
  const lines: Line[] = [];
  const principals = new Map<string, Principal>();
  const exporter = new InMemorySpanExporter();
  const recorder = new PrometheusMetricsRecorder({
    service: 'oes-api',
    environment: 'test',
    defaultMetrics: false,
  });
  let tracing: TracingHandle;
  let database: DatabaseHandle;
  let runtime: QueueRuntime;
  let app: TestApp;
  let logger: ReturnType<typeof createLogger>;
  let env: Record<string, string>;

  const spans = (): ReadableSpan[] => exporter.getFinishedSpans();
  const scrape = async (): Promise<string> => {
    const response = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    return response.body;
  };
  const sample = (text: string, pattern: RegExp): number => {
    const match = pattern.exec(text);
    return match?.[1] === undefined ? 0 : Number(match[1]);
  };
  const call = (method: string, path: string, headers: Record<string, string> = {}) =>
    app.inject({ method, url: path, headers: { origin: ALLOWED_ORIGIN, ...headers } });

  beforeAll(async () => {
    env = {
      DATABASE_URL: url ?? '',
      DATABASE_STARTUP_RETRIES: '0',
      DATABASE_SLOW_QUERY_MS: '20',
      METRICS_TOKEN: TOKEN,
      LOG_LEVEL: 'info',
    };
    const config = testConfig(env);
    logger = createLogger(config, {
      write(chunk: string) {
        lines.push(JSON.parse(chunk) as Line);
      },
    });
    tracing = startTracing({
      serviceName: 'oes-api',
      environment: 'test',
      version: '0.0.0-test',
      endpoint: null,
      sampleRatio: 1,
      exporter,
    });
    setMetrics(recorder);
    database = createDatabase(config, pino({ level: 'silent' }), recorder);
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    runtime = createQueueRuntime(config, database.db, recorder);
    principals.set('student', {
      userId: 'usr_student',
      sessionId: randomUUID(),
      roles: [ROLES.STUDENT],
      permissions: permissionsForRole(ROLES.STUDENT),
      tenant: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const built = await buildTestApp({
      env,
      logger: () => logger,
      metrics: recorder,
      healthChecks: [
        { name: 'database', critical: true, check: () => Promise.resolve() },
        {
          name: 'queue',
          critical: false,
          check: () =>
            Promise.reject(new Error('connect ECONNREFUSED postgres://user:secret@db:5432')),
        },
      ],
      sessionResolver: {
        resolve: (request: RequestLike) => {
          const who = request.headers['x-test-user'];
          return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
        },
      },
      routes: (api) => {
        api.api.get('/probe/items/:itemId', (request) => ok({ itemId: request.params.itemId }));
        api.api.get('/probe/db', async (request) => {
          await sql`select 1 as one`.execute(request.deps.db);
          await sql`select pg_sleep(0.05)`.execute(request.deps.db);
          return ok({});
        });
        api.api.get('/probe/boom', () => {
          throw new Error('database exploded');
        });
        api.api.get('/probe/auth', { preHandler: requireAuth }, () => ok({}));
      },
    });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await database.close();
    await tracing.shutdown();
  });

  // --- /metrics -------------------------------------------------------------------------------------

  it('protects /metrics with the bearer token, never with a session', async () => {
    const none = await call('GET', '/metrics');
    expect(none.statusCode).toBe(401);
    expect(none.headers['www-authenticate']).toContain('Bearer');
    const wrong = await call('GET', '/metrics', { authorization: 'Bearer wrong-token' });
    expect(wrong.statusCode).toBe(401);
    const student = await call('GET', '/metrics', { 'x-test-user': 'student' });
    expect(student.statusCode).toBe(401);
    const good = await call('GET', '/metrics', { authorization: `Bearer ${TOKEN}` });
    expect(good.statusCode).toBe(200);
    expect(String(good.headers['content-type'])).toContain('text/plain');
    expect(good.headers['cache-control']).toBe('no-store');
    expect(good.headers['access-control-allow-origin']).toBeUndefined();
    expect(good.body).not.toContain(TOKEN);
  });

  it('is invisible when disabled, and local-only without a token', async () => {
    const disabled = await buildTestApp({
      env: { ...env, METRICS_ENABLED: 'false' },
      metrics: recorder,
    });
    expect((await disabled.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
    await disabled.app.close();

    const { METRICS_TOKEN: _token, ...withoutToken } = env;
    const local = await buildTestApp({ env: withoutToken, metrics: recorder });
    expect((await local.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(200);
    await local.app.close();

    const restricted = await buildTestApp({
      env: { ...env, METRICS_ALLOWED_CIDRS: '10.0.0.0/8' },
      metrics: recorder,
    });
    const refused = await restricted.app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(refused.statusCode).toBe(403);
    await restricted.app.close();
  });

  it('refuses a deployed environment that enables metrics without a token', () => {
    const deployed = {
      APP_ENV: 'staging',
      DATABASE_URL: 'postgres://oes:oes@db.example.com:5432/oes',
      METRICS_ENABLED: 'true',
    };
    expect(() => testConfig(deployed)).toThrow();
  });

  // --- RED metrics by route template ----------------------------------------------------------------

  it('counts requests by route template, never by id, and splits errors by class', async () => {
    const id = randomUUID();
    await call('GET', `/probe/items/${id}`);
    await call('GET', '/probe/items/some-other-id');
    await call('GET', '/probe/boom');
    await call('GET', '/probe/auth');
    const text = await scrape();
    expect(text).not.toContain(id);
    expect(text).not.toContain('some-other-id');
    expect(
      sample(
        text,
        /http_requests_total\{[^}]*route="\/probe\/items\/:itemId"[^}]*status="200"[^}]*\} (\d+)/,
      ),
    ).toBe(2);
    expect(text).toMatch(
      /http_request_errors_total\{[^}]*route="\/probe\/boom"[^}]*status_class="5xx"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /authorization_failure_total\{[^}]*route="\/probe\/auth"[^}]*status="401"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /http_request_duration_ms_bucket\{(?=[^}]*route="\/probe\/items\/:itemId")(?=[^}]*le="\+Inf")[^}]*\} 2/,
    );
    expect(text).toContain('http_request_active');
    expect(text).toContain('service="oes-api"');
    expect(text).toContain('environment="test"');
  });

  // --- traces ---------------------------------------------------------------------------------------

  it('continues the caller trace, names the server span by route, and links logs to it', async () => {
    exporter.reset();
    lines.length = 0;
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const parentSpanId = '00f067aa0ba902b7';
    const response = await call('GET', `/probe/items/${randomUUID()}?token=abc`, {
      traceparent: `00-${traceId}-${parentSpanId}-01`,
      'x-correlation-id': 'cor_tracetest01',
    });
    expect(response.headers['x-trace-id']).toBe(traceId);
    const server = spans().find((span) => span.kind === SpanKind.SERVER);
    expect(server?.name).toBe('GET /probe/items/:itemId');
    expect(server?.spanContext().traceId).toBe(traceId);
    expect(server?.parentSpanContext?.spanId).toBe(parentSpanId);
    expect(server?.attributes['http.route']).toBe('/probe/items/:itemId');
    expect(server?.attributes['http.response.status_code']).toBe(200);
    expect(server?.attributes['oes.correlation_id']).toBe('cor_tracetest01');
    expect(JSON.stringify(server?.attributes)).not.toContain('token=abc');
    const logLine = lines.find((line) => line.message === 'API request completed');
    expect(logLine).toMatchObject({ traceId, correlationId: 'cor_tracetest01' });
    expect(typeof logLine?.spanId).toBe('string');
  });

  it('starts a new trace when the caller sent none or sent garbage', async () => {
    exporter.reset();
    const none = await call('GET', '/probe/items/a');
    const garbage = await call('GET', '/probe/items/b', { traceparent: 'not-a-traceparent' });
    expect(String(none.headers['x-trace-id'])).toMatch(/^[0-9a-f]{32}$/);
    expect(String(garbage.headers['x-trace-id'])).toMatch(/^[0-9a-f]{32}$/);
    const roots = spans().filter((span) => span.kind === SpanKind.SERVER);
    expect(roots.every((span) => span.parentSpanContext === undefined)).toBe(true);
  });

  it('traces and times database queries under the request span, without SQL text', async () => {
    exporter.reset();
    await call('GET', '/probe/db');
    const server = spans().find((span) => span.kind === SpanKind.SERVER);
    const queries = spans().filter((span) => span.name.startsWith('db '));
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      expect(query.kind).toBe(SpanKind.CLIENT);
      expect(query.spanContext().traceId).toBe(server?.spanContext().traceId);
      // The operation name, the system and (for a slow query) a flag: never the SQL or a parameter.
      for (const key of Object.keys(query.attributes)) {
        expect(['db_operation', 'db_system', 'oes.slow_query']).toContain(key);
      }
      expect(query.attributes.db_system).toBe('postgresql');
    }
    const text = await scrape();
    expect(text).toMatch(/db_query_duration_ms_count\{[^}]*operation="select"[^}]*\} \d+/);
    expect(
      sample(text, /db_slow_query_total\{[^}]*operation="select"[^}]*\} (\d+)/),
    ).toBeGreaterThanOrEqual(1);
    expect(text).toContain('db_pool_wait_time_ms_count');
  });

  it('times transactions by outcome', async () => {
    await withTransaction(database.db, (trx) => sql`select 1`.execute(trx));
    await expect(
      withTransaction(database.db, async () => {
        await Promise.resolve();
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    const text = await scrape();
    expect(text).toMatch(/db_transaction_duration_ms_count\{[^}]*outcome="commit"[^}]*\} \d+/);
    expect(text).toMatch(/db_transaction_duration_ms_count\{[^}]*outcome="rollback"[^}]*\} \d+/);
  });

  it('counts a lock timeout as a lock wait', async () => {
    const table = `apm_lock_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    await sql`create table ${sql.table(table)} (id int)`.execute(database.db);
    const before = sample(await scrape(), /db_lock_wait_total\{[^}]*\} (\d+)/);
    try {
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked: () => void = () => undefined;
      const lockedPromise = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holder = withTransaction(database.db, async (trx) => {
        await sql`lock table ${sql.table(table)} in access exclusive mode`.execute(trx);
        locked();
        await held;
      });
      await lockedPromise;
      await expect(
        withTransaction(database.db, async (trx) => {
          await sql`set local lock_timeout = '100ms'`.execute(trx);
          await sql`select * from ${sql.table(table)}`.execute(trx);
        }),
      ).rejects.toThrow();
      release();
      await holder;
    } finally {
      await sql`drop table ${sql.table(table)}`.execute(database.db);
    }
    const after = sample(await scrape(), /db_lock_wait_total\{[^}]*\} (\d+)/);
    expect(after).toBeGreaterThan(before);
  });

  // --- providers ------------------------------------------------------------------------------------

  it('traces and counts outbound provider calls, forwarding the trace context', async () => {
    exporter.reset();
    let sent: Record<string, string> = {};
    const client = createHttpClient({
      provider: 'testprovider',
      baseUrl: 'https://provider.example.test',
      timeoutMs: 1_000,
      maxRetries: 0,
      logger: pino({ level: 'silent' }),
      fetchImpl: (_url, init) => {
        sent = init?.headers as Record<string, string>;
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      },
    });
    await withSpan('caller', {}, () => client.request({ method: 'GET', path: '/ping' }));
    const clientSpan = spans().find((span) => span.name === 'http testprovider');
    expect(clientSpan?.kind).toBe(SpanKind.CLIENT);
    expect(clientSpan?.attributes.provider).toBe('testprovider');
    expect(sent.traceparent).toContain(clientSpan?.spanContext().traceId ?? 'missing');
    const text = await scrape();
    expect(text).toMatch(
      /integration_request_total\{[^}]*provider="testprovider"[^}]*outcome="success"[^}]*\} 1/,
    );
    expect(text).toMatch(
      /integration_request_duration_ms_count\{[^}]*provider="testprovider"[^}]*\} 1/,
    );
  });

  it('times payment gateway calls by provider', async () => {
    exporter.reset();
    const integrations = createIntegrations(testConfig(env), pino({ level: 'silent' }));
    await integrations.payments.createOrder({
      receipt: 'rcpt_1',
      amountMinor: 1000,
      currency: 'INR',
      idempotencyKey: 'apm-gateway-1',
    });
    expect(spans().some((span) => span.name === 'payment.gateway.create-order')).toBe(true);
    expect(await scrape()).toMatch(
      /payment_gateway_duration_ms_count\{[^}]*provider="mock"[^}]*\} 1/,
    );
  });

  // --- exam metrics ---------------------------------------------------------------------------------

  it('counts exam operations with enums only', async () => {
    const runner = instrumentExamRunner({
      saveAnswer: () => Promise.resolve({}),
      syncAnswers: () =>
        Promise.resolve({
          synced: [{ status: 'SYNCED' }, { status: 'SYNCED' }, { status: 'DUPLICATE' }],
          failed: [{ code: 'STALE_ANSWER_VERSION' }],
        }),
      resume: () => Promise.resolve({ sessionStatus: 'RESUMED' }),
      recordProctorEvent: () => Promise.resolve({}),
      recordProctorEvents: () => Promise.resolve({}),
      questions: () => Promise.resolve({}),
      submit: () => Promise.resolve({}),
    } as never) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const before = await scrape();
    await runner.saveAnswer?.('principal', 'attempt', 'question', {}, null);
    await runner.syncAnswers?.('principal', 'attempt', {}, null);
    await runner.resume?.('principal', 'attempt', {}, {});
    await runner.recordProctorEvent?.(
      'principal',
      'attempt',
      { eventType: 'NETWORK_DISCONNECTED' },
      null,
    );
    await runner.recordProctorEvents?.(
      'principal',
      'attempt',
      { events: [{ eventType: 'TAB_SWITCH' }, { eventType: 'TAB_SWITCH' }] },
      null,
    );
    await runner.questions?.('principal', 'attempt', null);
    await runner.submit?.('principal', 'attempt', {}, null);
    const text = await scrape();
    const delta = (pattern: RegExp) => sample(text, pattern) - sample(before, pattern);
    expect(delta(/exam_answer_save_total\{[^}]*result="success"[^}]*\} (\d+)/)).toBe(1);
    expect(delta(/exam_answer_save_total\{[^}]*result="stale"[^}]*\} (\d+)/)).toBe(1);
    expect(delta(/exam_answer_sync_total\{[^}]*result="synced"[^}]*\} (\d+)/)).toBe(2);
    expect(delta(/exam_answer_sync_total\{[^}]*result="duplicate"[^}]*\} (\d+)/)).toBe(1);
    expect(delta(/exam_answer_sync_failure_total\{[^}]*\} (\d+)/)).toBe(1);
    expect(delta(/exam_resume_total\{[^}]*\} (\d+)/)).toBe(1);
    expect(delta(/exam_proctor_event_total\{[^}]*type="TAB_SWITCH"[^}]*\} (\d+)/)).toBe(2);
    expect(delta(/exam_network_disconnect_total\{[^}]*\} (\d+)/)).toBe(1);
    expect(
      sample(text, /exam_answer_save_duration_ms_count\{[^}]*\} (\d+)/),
    ).toBeGreaterThanOrEqual(1);
    expect(
      sample(text, /exam_paper_fetch_duration_ms_count\{[^}]*\} (\d+)/),
    ).toBeGreaterThanOrEqual(1);
    expect(sample(text, /exam_submission_duration_ms_count\{[^}]*\} (\d+)/)).toBeGreaterThanOrEqual(
      1,
    );
    expect(text).not.toContain('"attempt"');
  });

  it('counts exam starts by level and snapshots', async () => {
    const attempts = instrumentExamAttempts({
      start: () =>
        Promise.resolve({ attempt: { level: 'LEVEL_2', resumed: false }, created: true }),
    } as never) as unknown as { start: () => Promise<unknown> };
    const monitoring = instrumentExamMonitoring({
      uploadSnapshot: () => Promise.resolve({ result: {}, created: true }),
    } as never) as unknown as { uploadSnapshot: () => Promise<unknown> };
    await attempts.start();
    await monitoring.uploadSnapshot();
    const text = await scrape();
    expect(text).toMatch(/exam_start_total\{[^}]*level="LEVEL_2"[^}]*\} \d+/);
    expect(text).toMatch(/exam_snapshot_upload_total\{[^}]*result="accepted"[^}]*\} \d+/);
    expect(text).toMatch(/exam_snapshot_processing_total\{[^}]*result="success"[^}]*\} \d+/);
  });

  // --- active sessions (server state) ---------------------------------------------------------------

  it('reports active sessions from exam attempts, not from heartbeats', async () => {
    const organizationId = randomUUID();
    await createTestOrganization(database.db, organizationId);
    const run = randomUUID().slice(0, 8);
    const category = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: organizationId,
          code: `APM-${run}`,
          name: `APM ${run}`,
          min_age: 9,
          max_age: 12,
          min_grade: 4,
          max_grade: 6,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const level = async (sequence: number) =>
      (
        await database.db
          .insertInto('exam_levels')
          .values({
            organization_id: organizationId,
            code: `Level ${String(sequence)}`,
            name: `Level ${String(sequence)}`,
            sequence,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const levelIds = [await level(1), await level(2)];
    const examFor = async (levelId: string, n: number) =>
      (
        await database.db
          .insertInto('exams')
          .values({
            organization_id: organizationId,
            category_id: category,
            exam_level_id: levelId,
            code: `APM-${run}-${String(n)}`,
            title: `APM exam ${String(n)}`,
            status: 'PUBLISHED',
            starts_at: new Date(Date.now() - 3_600_000),
            ends_at: new Date(Date.now() + 3_600_000),
            duration_minutes: 45,
            total_marks: 100,
            max_attempts: 5,
            fee_amount: 0,
            published_at: new Date(),
            cancelled_at: null,
            proctoring_enabled: false,
            template_version_id: null,
            pass_marks: null,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const exams = [await examFor(levelIds[0] ?? '', 1), await examFor(levelIds[1] ?? '', 2)];
    let counter = 0;
    const student = async (): Promise<string> => {
      counter += 1;
      const user = await database.db
        .insertInto('users')
        .values({
          organization_id: organizationId,
          school_id: null,
          email: `apm.${run}.${String(counter)}@example.com`,
          mobile: `+918${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
          password_hash: 'scrypt$unused',
          status: 'ACTIVE',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await database.db
        .insertInto('student_profiles')
        .values({
          user_id: user.id,
          organization_id: organizationId,
          school_id: null,
          school_name_other: 'APM School',
          full_name: `APM Student ${String(counter)}`,
          date_of_birth: '2015-05-01',
          age_at_registration: 11,
          grade: 5,
          gender: 'FEMALE',
          parent_guardian_name: 'Guardian',
          address: 'Address',
          category_id: category,
          category_status: 'ASSIGNED',
          category_review_reason: null,
        })
        .execute();
      return user.id;
    };
    const attempt = async (examId: string, studentId: string, expiresInMs: number) => {
      const registration = await sql<{ id: string }>`
        insert into exam_registrations (organization_id, exam_id, student_id, status, confirmed_at)
        values (${organizationId}, ${examId}, ${studentId}, 'CONFIRMED', now())
        returning id
      `.execute(database.db);
      await sql`
        insert into exam_attempts
          (organization_id, exam_id, student_id, registration_id, attempt_number, status,
           started_at, expires_at)
        values (${organizationId}, ${examId}, ${studentId}, ${registration.rows[0]?.id ?? ''},
          1, 'IN_PROGRESS', now() - interval '5 minutes', ${new Date(Date.now() + expiresInMs)})
      `.execute(database.db);
    };

    const before = await countActiveSessions(database.db);
    const a = await student();
    const b = await student();
    const c = await student();
    const d = await student();
    await attempt(exams[0] ?? '', a, 600_000);
    await attempt(exams[0] ?? '', b, 600_000);
    await attempt(exams[1] ?? '', c, 600_000);
    await attempt(exams[0] ?? '', d, -60_000); // past its deadline: not active
    const after = await countActiveSessions(database.db);
    expect((after.byLevel.LEVEL_1 ?? 0) - (before.byLevel.LEVEL_1 ?? 0)).toBe(2);
    expect((after.byLevel.LEVEL_2 ?? 0) - (before.byLevel.LEVEL_2 ?? 0)).toBe(1);
    expect(after.students - before.students).toBe(3);

    // The scrape computes the same gauges (and carries no exam, attempt or student id).
    const gauges = new PrometheusMetricsRecorder({
      service: 'oes-api',
      environment: 'test',
      defaultMetrics: false,
    });
    registerRuntimeCollectors({
      metrics: gauges,
      db: database.db,
      cache: disabledCacheService(logger, gauges),
      sessionCacheMs: 0,
    });
    const text = await gauges.render();
    expect(text).toMatch(/exam_active_attempts\{level="LEVEL_1"[^}]*\} \d+/);
    expect(text).toMatch(/exam_active_attempts\{level="LEVEL_2"[^}]*\} \d+/);
    expect(text).toMatch(/exam_active_students\{[^}]*\} \d+/);
    expect(text).not.toContain(a);
    expect(text).not.toContain(exams[0] ?? 'x');
  });

  // --- health ---------------------------------------------------------------------------------------

  it('reports readiness by dependency without any connection detail', async () => {
    const response = await call('GET', '/health/ready');
    const body = JSON.parse(response.body) as {
      status: string;
      dependencies: Record<string, string>;
    };
    expect(body.dependencies).toEqual({
      database: 'healthy',
      redis: 'disabled',
      queue: 'unhealthy',
    });
    expect(body.status).toBe('degraded');
    expect(response.body).not.toContain('postgres://');
    expect(response.body).not.toContain('secret');
    expect((await call('GET', '/health/live')).statusCode).toBe(200);
  });

  // --- queue and worker -----------------------------------------------------------------------------

  it('carries the trace context through the outbox, the broker and the worker', async () => {
    exporter.reset();
    const idempotencyKey = `apm-observability:${randomUUID()}`;
    let producerTraceId = '';
    await runWithCorrelation({ correlationId: 'cor_tracequeue1' }, () =>
      withSpan('request-like', {}, async () => {
        producerTraceId = injectTraceContext().traceparent?.split('-')[1] ?? '';
        await withTransaction(database.db, (trx) =>
          addOutboxEvent(trx, {
            queue: 'notifications',
            messageType: 'queue.probe',
            version: 1,
            source: 'apm-observability-test',
            idempotencyKey,
            organizationId: null,
            payload: { sequence: 1, failTimes: 0 },
          }),
        );
      }),
    );
    expect(producerTraceId).toMatch(/^[0-9a-f]{32}$/);
    const row = await sql<{ id: string; traceparent: string | null }>`
      select id, traceparent from outbox_events where idempotency_key = ${idempotencyKey}
    `.execute(database.db);
    expect(row.rows[0]?.traceparent).toContain(producerTraceId);
    const messageId = row.rows[0]?.id ?? '';

    const relay = new OutboxRelay(database.db, runtime.publisher, logger, 1_000);
    for (let round = 0; round < 20 && (await relay.runOnce()); round += 1) {
      // keep draining: the outbox is shared with the other suites
    }
    const stored = await sql<{ envelope: { traceparent?: string } }>`
      select envelope from queue_messages where id = ${messageId}
    `.execute(database.db);
    expect(stored.rows[0]?.envelope.traceparent).toContain(producerTraceId);

    const consumer = new QueueConsumer({
      settings: runtime.settings.get('notifications') as never,
      broker: runtime.broker,
      deadLetters: runtime.deadLetters,
      handler: () => Promise.resolve(),
      logger,
      metrics: recorder,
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
    expect(await consumer.handle(delivery)).toBe('acked');

    const worker = spans().find((span) => span.name === 'queue notifications process');
    expect(worker?.kind).toBe(SpanKind.CONSUMER);
    expect(worker?.spanContext().traceId).toBe(producerTraceId);
    expect(worker?.attributes.queue).toBe('notifications');
    const text = await scrape();
    expect(text).toMatch(
      /worker_jobs_total\{[^}]*worker="notifications"[^}]*result="success"[^}]*\} \d+/,
    );
    expect(text).toMatch(/worker_job_duration_ms_count\{[^}]*worker="notifications"[^}]*\} \d+/);
    expect(text).toMatch(
      /queue_consumed_total\{[^}]*queue="notifications"[^}]*outcome="acked"[^}]*\} \d+/,
    );
    expect(text).toMatch(
      /queue_processing_duration_ms_count\{[^}]*queue="notifications"[^}]*\} \d+/,
    );
    expect(trace.getActiveSpan()).toBeUndefined();
  });

  it('stamps trigger-made outbox events with the transaction trace context', async () => {
    const table = `apm_trace_probe_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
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
      let traceId = '';
      await runWithCorrelation({ correlationId: 'cor_tracetrigger' }, () =>
        withSpan('request-like', {}, async () => {
          traceId = injectTraceContext().traceparent?.split('-')[1] ?? '';
          await withTransaction(database.db, async (trx) => {
            await sql`insert into ${sql.table(table)} values (${inside}, null, 'QUEUED', now())`.execute(
              trx,
            );
          });
        }),
      );
      await sql`insert into ${sql.table(table)} values (${outside}, null, 'QUEUED', now())`.execute(
        database.db,
      );
      const events = await sql<{ job: string; traceparent: string | null }>`
        select payload ->> 'jobId' as job, traceparent from outbox_events
        where payload ->> 'source' = ${table}
      `.execute(database.db);
      const byJob = new Map(events.rows.map((event) => [event.job, event.traceparent]));
      expect(byJob.get(inside)).toContain(traceId);
      expect(byJob.get(outside)).toBeNull();
    } finally {
      await sql`drop table ${sql.table(table)}`.execute(database.db);
    }
  });

  // --- browser telemetry ----------------------------------------------------------------------------

  it('turns browser telemetry into frontend metrics and refuses anything off the allow-list', async () => {
    const post = (payload: unknown) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/client-telemetry',
        headers: { origin: ALLOWED_ORIGIN },
        payload,
      });
    const accepted = await post({
      metrics: [
        {
          name: 'frontend_exam_operation_duration_ms',
          labels: { operation: 'answer_save', level: 'LEVEL_1' },
          count: 2,
          sum: 300,
          buckets: [0, 1, 1, 0, 0, 0, 0, 0, 0],
        },
        {
          name: 'frontend_api_request_duration_ms',
          labels: {
            route: '/api/v1/student/exam-attempts/:attemptId/questions',
            method: 'GET',
            status: '200',
          },
          count: 1,
          sum: 90,
          buckets: [0, 1, 0, 0, 0, 0, 0, 0, 0],
        },
        { name: 'frontend_js_error_total', labels: { operation: 'error' }, count: 3 },
      ],
    });
    expect(accepted.statusCode).toBe(202);
    expect(JSON.parse(accepted.body)).toEqual({ data: { accepted: 3 } });
    const text = await scrape();
    expect(text).toMatch(
      /frontend_exam_operation_duration_ms_count\{[^}]*operation="answer_save"[^}]*\} 2/,
    );
    expect(text).toMatch(/frontend_api_request_duration_ms_count\{[^}]*status="2xx"[^}]*\} 1/);
    expect(text).toMatch(/frontend_js_error_total\{[^}]*operation="error"[^}]*\} 3/);

    for (const bad of [
      { metrics: [{ name: 'frontend_page_load_duration_ms', labels: { userId: 'u1' }, count: 1 }] },
      { metrics: [{ name: 'http_requests_total', count: 1 }] },
      { metrics: [] },
      { metrics: [{ name: 'frontend_page_load_duration_ms', count: 1 }], extra: 1 },
    ]) {
      expect((await post(bad)).statusCode).toBe(400);
    }
    const oversized = await post({
      metrics: [{ name: 'frontend_page_load_duration_ms', labels: { route: '/x' }, count: 1 }],
      pad: 'x'.repeat(20_000),
    });
    expect(oversized.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('rate limits the browser telemetry endpoint', async () => {
    const body = {
      metrics: [{ name: 'frontend_js_error_total', labels: { operation: 'error' }, count: 1 }],
    };
    let limited = 0;
    for (let index = 0; index < 25; index += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/client-telemetry',
        headers: { origin: ALLOWED_ORIGIN },
        payload: body,
      });
      if (response.statusCode === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });
});

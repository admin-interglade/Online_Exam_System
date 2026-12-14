import { randomUUID } from 'node:crypto';

import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Role, ROLES } from '../../src/common/constants/roles.js';
import type { Principal } from '../../src/common/security/principal.js';
import type { RequestLike } from '../../src/common/security/session.js';
import { createDatabase, type DatabaseHandle } from '../../src/database/client.js';
import { createMigrator } from '../../src/database/migrator.js';
import { permissionsForRole } from '../../src/modules/auth/index.js';
import { operationsContext } from '../../src/modules/operations/operations.controller.js';
import { PrometheusMetricsRecorder } from '../../src/observability/prometheus-metrics.js';
import { createTestOrganization } from '../helpers/database.js';
import {
  ALLOWED_ORIGIN,
  buildTestApp,
  type InjectResponse,
  type TestApp,
} from '../helpers/test-app.js';

/**
 * Alerting, incidents, maintenance, thresholds, exam windows, readiness and the exam operations
 * dashboard (docs/alerting-operations-api.md) against PostgreSQL: the Alertmanager webhook (bearer
 * token, idempotency, sanitization, size), the alert and incident lifecycle, auto incidents,
 * maintenance windows, configurable thresholds, the exam-window state machine and its gauges, the
 * readiness checklist and the dashboard shape. Set TEST_DATABASE_URL to enable.
 */
const url = process.env.TEST_DATABASE_URL;
const ADMIN = '/api/v1/admin/operations';
const WEBHOOK = '/api/v1/operations/alertmanager-webhook';
const TOKEN = 'ops-webhook-token-0123456789abcdef0123456789';

interface ErrorBody {
  error: { code: string; message: string; details?: { field?: string; issue: string }[] };
}
interface Alert {
  id: string;
  status: string;
  severity: string;
  alertname: string;
  incidentId: string | null;
  incidentNumber: string | null;
  occurrenceCount: number;
  acknowledgedBy: string | null;
  labels: Record<string, string>;
  links: Record<string, string | null>;
  description: string;
  runbook: { name: string; path: string } | null;
  events: { eventType: string }[];
}
interface Incident {
  id: string;
  number: string;
  status: string;
  severity: string;
  ownerUserId: string | null;
  events: { eventType: string; note: string | null }[];
  alerts: { id: string }[];
  alertCount: number;
  followUpActions: string[];
  jiraKey: string | null;
}

describe.skipIf(!url)('Alerting and operations (PostgreSQL)', () => {
  const org = randomUUID();
  const run = String(Math.floor(Math.random() * 100_000)).padStart(5, '0');
  const principals = new Map<string, Principal>();
  let database: DatabaseHandle;
  let app: TestApp;
  let sink: { events: { action: string; actor: { type: string } }[] };
  let metrics: PrometheusMetricsRecorder;
  let bare: TestApp;
  let sequence = 0;
  let levelId: string;
  let categoryId: string;

  const call = (who: string | null, method: string, path: string, payload?: unknown) =>
    app.inject({
      method,
      url: path,
      headers: { origin: ALLOWED_ORIGIN, ...(who ? { 'x-test-user': who } : {}) },
      payload,
    });
  const hook = (payload: unknown, token: string | null = TOKEN, target: TestApp = app) =>
    target.inject({
      method: 'POST',
      url: WEBHOOK,
      headers: { origin: ALLOWED_ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      payload,
    });
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- test readability
  const data = <T>(response: InjectResponse, status = 200) => {
    expect(response.statusCode, response.body).toBe(status);
    return response.json<{ data: T }>().data;
  };
  const errorOf = (response: InjectResponse) => response.json<ErrorBody>().error;

  async function createUser(role: Role): Promise<Principal> {
    sequence += 1;
    const n = String(sequence).padStart(4, '0');
    const user = await database.db
      .insertInto('users')
      .values({
        organization_id: org,
        school_id: null,
        email: `ops.${run}.${n}@example.com`,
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
    return {
      userId: user.id,
      sessionId: randomUUID(),
      roles: [role],
      permissions: permissionsForRole(role),
      tenant: role === ROLES.STUDENT ? null : { organizationId: org, schoolId: null },
      expiresAt: new Date(Date.now() + 3_600_000),
    };
  }

  /** The alert name of a test, unique per run (the database may hold alerts of earlier runs). */
  const named = (name: string) => `${name}${run}`;

  /** An Alertmanager alert; `name` makes the fingerprint unique per test. */
  const alert = (
    name: string,
    severity: string,
    overrides: Record<string, unknown> = {},
    status = 'firing',
  ) => ({
    status,
    fingerprint: `fp-${run}-${name}`,
    labels: {
      alertname: named(name),
      severity,
      service: 'oes-api',
      environment: 'production',
      alert_key: 'queue_depth',
      queue: 'exam.evaluation',
    },
    annotations: {
      summary: `${name} summary`,
      description: 'Current value 6000 messages',
      current_value: '6000.00',
      threshold: '5000.00',
      dashboard_url: 'https://grafana.example.com/d/oes-queue',
      runbook_url: 'https://runbooks.example.com/queue-backlog.md',
    },
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    ...(status === 'resolved' ? { endsAt: new Date().toISOString() } : {}),
    ...overrides,
  });
  const delivery = (...alerts: unknown[]) => ({
    version: '4',
    status: 'firing',
    receiver: 'oes-record',
    alerts,
  });

  async function createExam(startsInMinutes: number, lengthMinutes: number): Promise<string> {
    sequence += 1;
    const row = await database.db
      .insertInto('exams')
      .values({
        organization_id: org,
        category_id: categoryId,
        exam_level_id: levelId,
        code: `OPS-${run}-${String(sequence)}`,
        title: `Operations exam ${String(sequence)}`,
        status: 'PUBLISHED',
        starts_at: new Date(Date.now() + startsInMinutes * 60_000),
        ends_at: new Date(Date.now() + (startsInMinutes + lengthMinutes) * 60_000),
        duration_minutes: lengthMinutes,
        total_marks: 100,
        max_attempts: 1,
        fee_amount: 0,
        published_at: new Date(),
        proctoring_enabled: false,
        template_version_id: null,
        pass_marks: 40,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  beforeAll(async () => {
    const env = { DATABASE_URL: url ?? '', DATABASE_STARTUP_RETRIES: '0' };
    const testConfig = (await import('../helpers/test-app.js')).testConfig;
    database = createDatabase(testConfig(env), pino({ level: 'silent' }));
    await database.waitUntilReady();
    expect((await createMigrator(database.db).migrateToLatest()).error).toBeUndefined();
    await createTestOrganization(database.db, org);
    categoryId = (
      await database.db
        .insertInto('student_categories')
        .values({
          organization_id: org,
          code: `OPS-${run}`,
          name: `Ops category ${run}`,
          min_age: 9,
          max_age: 16,
          min_grade: 4,
          max_grade: 10,
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    levelId = (
      await database.db
        .insertInto('exam_levels')
        .values({ organization_id: org, code: `Ops ${run}`, name: 'Ops level', sequence: 1 })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    principals.set('portal', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('portal2', await createUser(ROLES.PORTAL_ADMIN));
    principals.set('orgAdmin', await createUser(ROLES.ORGANIZATION_ADMIN));
    principals.set('school', await createUser(ROLES.SCHOOL_ADMIN));
    principals.set('student', await createUser(ROLES.STUDENT));

    metrics = new PrometheusMetricsRecorder({
      service: 'oes-api',
      environment: 'test',
      defaultMetrics: false,
    });
    const sessionResolver = {
      resolve: (request: RequestLike) => {
        const who = request.headers['x-test-user'];
        return Promise.resolve(typeof who === 'string' ? (principals.get(who) ?? null) : null);
      },
    };
    const built = await buildTestApp({
      env: { ...env, ALERT_WEBHOOK_TOKEN: TOKEN },
      dbSettings: true,
      metrics,
      sessionResolver,
    });
    app = built.app;
    sink = built.auditSink;
    bare = (await buildTestApp({ env, dbSettings: true, sessionResolver })).app;
  }, 60_000);

  afterAll(async () => {
    await bare.close();
    await app.close();
    await database.close();
  });

  // ==============================================================================================
  // Webhook
  // ==============================================================================================

  it('answers 404 when no webhook token is configured', async () => {
    const response = await hook(delivery(alert('NoToken', 'P2')), TOKEN, bare);
    expect(response.statusCode).toBe(404);
  });

  it('rejects a missing or wrong bearer token without reading the body', async () => {
    expect((await hook(delivery(alert('Nope', 'P2')), null)).statusCode).toBe(401);
    expect(
      (await hook(delivery(alert('Nope', 'P2')), 'wrong-token-wrong-token-wrong-token-1'))
        .statusCode,
    ).toBe(401);
    expect((await hook('not an object', null)).statusCode).toBe(401);
    const none = await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`);
    expect(
      data<{ items: Alert[] }>(none).items.some((item) => item.alertname === named('Nope')),
    ).toBe(false);
  });

  it('rejects a body that is not an Alertmanager delivery', async () => {
    const response = await hook({ nothing: true });
    expect(response.statusCode).toBe(400);
  });

  it('rejects a body larger than 256 KB', async () => {
    const big = delivery(
      ...Array.from({ length: 3000 }, (_, index) =>
        alert(`Big${String(index)}`, 'P3', { annotations: { summary: 'x'.repeat(100) } }),
      ),
    );
    expect(JSON.stringify(big).length).toBeGreaterThan(262_144);
    const response = await hook(big);
    expect(response.statusCode).toBe(413);
    expect(errorOf(response).code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('records a firing alert once however often it is delivered', async () => {
    const payload = delivery(alert('IdempotentAlert', 'P2'));
    const first = data<{ firing: number; incidentsCreated: number }>(await hook(payload));
    expect(first.firing).toBe(1);
    await hook(payload);
    await hook(payload);
    const list = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    ).items.filter((item) => item.alertname === named('IdempotentAlert'));
    expect(list).toHaveLength(1);
    expect(list[0]?.occurrenceCount).toBe(3);
    expect(list[0]?.status).toBe('TRIGGERED');
    expect(list[0]?.incidentId).toBeNull(); // P2 does not open an incident
  });

  it('counts every delivery when the same new alert arrives many times at once', async () => {
    const payload = delivery(alert('ConcurrentAlert', 'P2'));
    const answers = await Promise.all(Array.from({ length: 20 }, () => hook(payload)));
    expect(answers.every((answer) => answer.statusCode === 200)).toBe(true);
    const rows = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    ).items.filter((item) => item.alertname === named('ConcurrentAlert'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.occurrenceCount).toBe(20);
  });

  it('keeps allow-listed fields, drops unsafe links and sanitizes text', async () => {
    await hook(
      delivery(
        alert('SanitizedAlert', 'P2', {
          labels: {
            alertname: named('SanitizedAlert'),
            severity: 'P2',
            service: 'oes-api',
            environment: 'production',
            alert_key: 'queue_depth',
            instance: '10.1.2.3:8080',
            student_email: 'secret@example.com',
          },
          annotations: {
            summary: 'Bearer abc.def.ghi leaked',
            description: 'see https://x.example.com/?token=supersecret in the text',
            runbook_url: 'https://runbooks.example.com/queue-backlog.md',
            dashboard_url: 'http://insecure.example.com',
            logs_url: 'javascript:alert(1)',
          },
        }),
      ),
    );
    const list = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    );
    const row = list.items.find((item) => item.alertname === named('SanitizedAlert'));
    const detail = data<Alert>(await call('portal', 'GET', `${ADMIN}/alerts/${row?.id ?? ''}`));
    expect(Object.keys(detail.labels)).not.toContain('instance');
    expect(Object.keys(detail.labels)).not.toContain('student_email');
    expect(JSON.stringify(detail)).not.toContain('secret@example.com');
    expect(JSON.stringify(detail)).not.toContain('10.1.2.3');
    expect(JSON.stringify(detail)).not.toMatch(/abc\.def\.ghi/);
    expect(JSON.stringify(detail)).not.toContain('supersecret');
    expect(detail.links.dashboardUrl).toBeNull();
    expect(detail.links.logsUrl).toBeNull();
    expect(detail.links.runbookUrl).toBe('https://runbooks.example.com/queue-backlog.md');
    expect(detail.runbook).toEqual({
      name: 'queue-backlog',
      path: 'docs/runbooks/queue-backlog.md',
    });
  });

  it('creates one incident for a P0 alert, joins a repeat, and closes the alert (not the incident) when it resolves', async () => {
    const firing = alert('PagedAlert', 'P0');
    const first = data<{ incidentsCreated: number }>(await hook(delivery(firing)));
    expect(first.incidentsCreated).toBe(1);
    const again = data<{ incidentsCreated: number }>(await hook(delivery(firing)));
    expect(again.incidentsCreated).toBe(0);

    const row = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    ).items.find((item) => item.alertname === named('PagedAlert'));
    expect(row?.incidentNumber).toMatch(/^INC-\d{4}-\d{4,}$/);

    // Another instance of the same alert (a different fingerprint) joins the open incident.
    const sibling = alert('PagedAlert', 'P0', { fingerprint: `fp-${run}-PagedAlert-2` });
    expect(data<{ incidentsCreated: number }>(await hook(delivery(sibling))).incidentsCreated).toBe(
      0,
    );

    const resolved = data<{ resolved: number }>(
      await hook(delivery(alert('PagedAlert', 'P0', {}, 'resolved'))),
    );
    expect(resolved.resolved).toBe(1);
    const after = data<Alert>(await call('portal', 'GET', `${ADMIN}/alerts/${row?.id ?? ''}`));
    expect(after.status).toBe('RESOLVED');
    expect(after.events.map((event) => event.eventType)).toEqual(
      expect.arrayContaining(['TRIGGERED', 'INCIDENT_LINKED', 'RESOLVED']),
    );
    const incident = data<Incident>(
      await call('portal', 'GET', `${ADMIN}/incidents/${row?.incidentId ?? ''}`),
    );
    expect(incident.status).toBe('TRIGGERED');
    expect(incident.alertCount).toBe(2);
    expect(incident.events.map((event) => event.eventType)).toContain('ALERT_CLEARED');
  });

  // ==============================================================================================
  // Permissions
  // ==============================================================================================

  it('lets administrators read, only the portal admin manage, and keeps everyone else out', async () => {
    expect((await call(null, 'GET', `${ADMIN}/alerts`)).statusCode).toBe(401);
    expect((await call('student', 'GET', `${ADMIN}/alerts`)).statusCode).toBe(403);
    expect((await call('school', 'GET', `${ADMIN}/alerts/summary`)).statusCode).toBe(403);
    expect((await call('orgAdmin', 'GET', `${ADMIN}/alerts`)).statusCode).toBe(200);
    expect((await call('orgAdmin', 'GET', `${ADMIN}/exam-dashboard`)).statusCode).toBe(200);
    const denied = await call('orgAdmin', 'POST', `${ADMIN}/incidents`, {
      title: 'Not allowed',
      severity: 'P3',
    });
    expect(denied.statusCode).toBe(403);
    expect(
      (
        await call('orgAdmin', 'PUT', `${ADMIN}/alert-profiles`, {
          items: [{ alertKey: 'api_p95_latency', mode: 'exam', level: 'warning', threshold: 400 }],
        })
      ).statusCode,
    ).toBe(403);
    expect((await call('student', 'POST', `${ADMIN}/readiness/run`, {})).statusCode).toBe(403);
  });

  // ==============================================================================================
  // Alerts
  // ==============================================================================================

  it('summarizes active alerts by severity, status and service', async () => {
    await hook(
      delivery(
        alert('SummaryP1', 'P1', {
          labels: {
            alertname: named('SummaryP1'),
            severity: 'P1',
            service: `summary-svc-${run}`,
            environment: 'production',
          },
        }),
      ),
    );
    const summary = data<{
      active: number;
      bySeverity: Record<string, number>;
      byStatus: Record<string, number>;
      byService: { service: string; count: number }[];
      openIncidents: number;
    }>(await call('portal', 'GET', `${ADMIN}/alerts/summary?range=24h`));
    expect(summary.active).toBeGreaterThanOrEqual(3);
    expect(summary.bySeverity.P1).toBeGreaterThanOrEqual(1);
    expect(summary.byStatus.TRIGGERED).toBeGreaterThanOrEqual(1);
    expect(summary.byStatus.RESOLVED).toBeGreaterThanOrEqual(1);
    expect(summary.byService.find((item) => item.service === `summary-svc-${run}`)?.count).toBe(1);
    expect(summary.openIncidents).toBeGreaterThanOrEqual(1);
  });

  it('lists alerts with filters and a pagination block inside data', async () => {
    const page = data<{
      items: Alert[];
      pagination: { page: number; pageSize: number; totalItems: number };
    }>(await call('portal', 'GET', `${ADMIN}/alerts?severity=P1&state=open&pageSize=5`));
    expect(page.pagination.pageSize).toBe(5);
    expect(page.items.every((item) => item.severity === 'P1' && item.status !== 'RESOLVED')).toBe(
      true,
    );
    const filtered = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?service=summary-svc-${run}`),
    );
    expect(filtered.items).toHaveLength(1);
    expect((await call('portal', 'GET', `${ADMIN}/alerts?severity=P9`)).statusCode).toBe(400);
  });

  it('acknowledges an alert once, moves it forward only and audits each change', async () => {
    await hook(delivery(alert('AckAlert', 'P2')));
    const row = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    ).items.find((item) => item.alertname === named('AckAlert'));
    const id = row?.id ?? '';
    const acked = data<Alert>(
      await call('portal', 'POST', `${ADMIN}/alerts/${id}/acknowledge`, { note: 'On it' }),
    );
    expect(acked.status).toBe('ACKNOWLEDGED');
    expect(acked.acknowledgedBy).toBe(principals.get('portal')?.userId);
    expect(
      data<Alert>(await call('portal2', 'POST', `${ADMIN}/alerts/${id}/acknowledge`, {}))
        .acknowledgedBy,
    ).toBe(principals.get('portal')?.userId);
    expect(
      data<Alert>(
        await call('portal', 'POST', `${ADMIN}/alerts/${id}/status`, { status: 'INVESTIGATING' }),
      ).status,
    ).toBe('INVESTIGATING');
    const back = await call('portal', 'POST', `${ADMIN}/alerts/${id}/status`, {
      status: 'ACKNOWLEDGED',
    });
    expect(back.statusCode).toBe(409);
    expect(errorOf(back).code).toBe('INVALID_STATUS_TRANSITION');
    expect(sink.events.some((event) => event.action === 'operations.alert.acknowledged')).toBe(
      true,
    );
    expect(sink.events.some((event) => event.action === 'operations.alert.status-changed')).toBe(
      true,
    );
    expect((await call('portal', 'GET', `${ADMIN}/alerts/${randomUUID()}`)).statusCode).toBe(404);
  });

  // ==============================================================================================
  // Incidents
  // ==============================================================================================

  it('runs an incident through its lifecycle with owner, post-incident notes and a reopen', async () => {
    const portalId = principals.get('portal')?.userId ?? '';
    const created = data<Incident>(
      await call('portal', 'POST', `${ADMIN}/incidents`, {
        title: 'Evaluation backlog',
        severity: 'P1',
        affectedService: 'evaluation-worker',
        ownerUserId: portalId,
      }),
      201,
    );
    expect(created.number).toMatch(/^INC-/);
    expect(created.status).toBe('TRIGGERED');
    expect(created.ownerUserId).toBe(portalId);
    const path = `${ADMIN}/incidents/${created.id}`;

    expect(
      data<Incident>(await call('portal', 'PUT', path, { status: 'ACKNOWLEDGED' })).status,
    ).toBe('ACKNOWLEDGED');
    expect(
      data<Incident>(
        await call('portal', 'PUT', path, {
          status: 'INVESTIGATING',
          note: 'Looking at the worker',
        }),
      ).status,
    ).toBe('INVESTIGATING');
    const back = await call('portal', 'PUT', path, { status: 'TRIGGERED' });
    expect(back.statusCode).toBe(409);
    expect(errorOf(back).code).toBe('INVALID_STATUS_TRANSITION');

    const mitigated = data<Incident>(
      await call('portal', 'PUT', path, {
        status: 'MITIGATED',
        rootCause: 'A stuck consumer',
        jiraKey: 'OES-321',
      }),
    );
    expect(mitigated.jiraKey).toBe('OES-321');
    const resolved = data<Incident & { resolvedAt: string | null; mitigatedAt: string | null }>(
      await call('portal', 'PUT', path, {
        status: 'RESOLVED',
        resolutionNotes: 'Restarted the consumer',
        followUpActions: ['Add an alert on consumer count', 'Review concurrency'],
      }),
    );
    expect(resolved.resolvedAt).not.toBeNull();
    expect(resolved.mitigatedAt).not.toBeNull();
    expect(resolved.followUpActions).toHaveLength(2);

    const noNote = await call('portal', 'PUT', path, { status: 'INVESTIGATING' });
    expect(noNote.statusCode).toBe(400);
    expect(
      data<Incident>(
        await call('portal', 'PUT', path, { status: 'INVESTIGATING', note: 'It came back' }),
      ).status,
    ).toBe('INVESTIGATING');
    const withNote = data<Incident>(
      await call('portal', 'POST', `${path}/notes`, { note: 'Second consumer added' }),
    );
    expect(withNote.events.map((event) => event.eventType)).toEqual(
      expect.arrayContaining([
        'CREATED',
        'STATUS_CHANGED',
        'REOPENED',
        'NOTE',
        'POST_INCIDENT_UPDATED',
      ]),
    );
  });

  it('refuses an owner who is not an administrator and a malformed Jira key', async () => {
    const student = principals.get('student')?.userId ?? '';
    const bad = await call('portal', 'POST', `${ADMIN}/incidents`, {
      title: 'Bad owner',
      severity: 'P2',
      ownerUserId: student,
    });
    expect(bad.statusCode).toBe(400);
    const jira = await call('portal', 'POST', `${ADMIN}/incidents`, {
      title: 'Bad key',
      severity: 'P2',
      jiraKey: 'not a key',
    });
    expect(jira.statusCode).toBe(400);
    const operators = data<{ id: string }[]>(await call('portal', 'GET', `${ADMIN}/operators`));
    expect(operators.some((operator) => operator.id === student)).toBe(false);
    expect(operators.some((operator) => operator.id === principals.get('portal')?.userId)).toBe(
      true,
    );
  });

  it('opens an incident from an alert once and acknowledges its alerts with it', async () => {
    await hook(delivery(alert('FromAlert', 'P2')));
    const row = data<{ items: Alert[] }>(
      await call('portal', 'GET', `${ADMIN}/alerts?pageSize=100`),
    ).items.find((item) => item.alertname === named('FromAlert'));
    const body = { title: 'Escalated by hand', severity: 'P1', alertId: row?.id };
    const incident = data<Incident>(await call('portal', 'POST', `${ADMIN}/incidents`, body), 201);
    expect(incident.alerts.map((item) => item.id)).toEqual([row?.id]);
    const again = await call('portal', 'POST', `${ADMIN}/incidents`, body);
    expect(again.statusCode).toBe(409);
    await call('portal', 'PUT', `${ADMIN}/incidents/${incident.id}`, { status: 'ACKNOWLEDGED' });
    const alertAfter = data<Alert>(await call('portal', 'GET', `${ADMIN}/alerts/${row?.id ?? ''}`));
    expect(alertAfter.status).toBe('ACKNOWLEDGED');
  });

  it('lists incidents with severity and status filters', async () => {
    const open = data<{ items: Incident[]; pagination: { totalItems: number } }>(
      await call('portal', 'GET', `${ADMIN}/incidents?state=open&pageSize=50`),
    );
    expect(open.items.length).toBeGreaterThan(0);
    expect(open.items.every((item) => item.status !== 'RESOLVED')).toBe(true);
    const p0 = data<{ items: Incident[] }>(
      await call('portal', 'GET', `${ADMIN}/incidents?severity=P0`),
    );
    expect(p0.items.every((item) => item.severity === 'P0')).toBe(true);
  });

  // ==============================================================================================
  // Maintenance windows
  // ==============================================================================================

  it('plans, changes, cancels and deletes maintenance windows and exposes their gauges', async () => {
    const soon = new Date(Date.now() + 20 * 60_000);
    const created = data<{ id: string; phase: string; status: string }>(
      await call('portal', 'POST', `${ADMIN}/maintenance-windows`, {
        title: 'Database upgrade',
        scope: `db-${run}`,
        startsAt: soon.toISOString(),
        endsAt: new Date(soon.getTime() + 3_600_000).toISOString(),
      }),
      201,
    );
    expect(created.phase).toBe('UPCOMING');

    const running = data<{ id: string; phase: string }>(
      await call('portal', 'POST', `${ADMIN}/maintenance-windows`, {
        title: 'Running now',
        scope: `now-${run}`,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
      201,
    );
    expect(running.phase).toBe('ACTIVE');

    const text = await metrics.render();
    expect(text).toMatch(new RegExp(`oes_maintenance_active\\{[^}]*scope="now-${run}"[^}]*\\} 1`));
    expect(text).toMatch(new RegExp(`oes_maintenance_active\\{[^}]*scope="db-${run}"[^}]*\\} 0`));
    const startsIn = new RegExp(
      `oes_maintenance_starts_in_seconds\\{[^}]*scope="db-${run}"[^}]*\\} (\\d+)`,
    ).exec(text);
    expect(Number(startsIn?.[1])).toBeGreaterThan(900);
    expect(Number(startsIn?.[1])).toBeLessThanOrEqual(1200);

    const bad = await call('portal', 'POST', `${ADMIN}/maintenance-windows`, {
      title: 'Backwards',
      scope: 'all',
      startsAt: soon.toISOString(),
      endsAt: new Date(soon.getTime() - 1000).toISOString(),
    });
    expect(bad.statusCode).toBe(409);
    expect(errorOf(bad).code).toBe('MAINTENANCE_WINDOW_INVALID');
    const past = await call('portal', 'POST', `${ADMIN}/maintenance-windows`, {
      title: 'Over already',
      scope: 'all',
      startsAt: new Date(Date.now() - 7_200_000).toISOString(),
      endsAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
    expect(past.statusCode).toBe(409);

    // An active window can be cancelled but not deleted; an upcoming one can be deleted.
    expect(
      (await call('portal', 'DELETE', `${ADMIN}/maintenance-windows/${running.id}`)).statusCode,
    ).toBe(409);
    const cancelled = data<{ phase: string }>(
      await call('portal', 'PUT', `${ADMIN}/maintenance-windows/${running.id}`, {
        status: 'CANCELLED',
      }),
    );
    expect(cancelled.phase).toBe('CANCELLED');
    expect(
      (await metrics.render()).match(
        new RegExp(`oes_maintenance_active\\{[^}]*scope="now-${run}"[^}]*\\} 0`),
      ),
    ).not.toBeNull();
    expect(
      (await call('portal', 'DELETE', `${ADMIN}/maintenance-windows/${created.id}`)).statusCode,
    ).toBe(204);
    const list = data<{ id: string }[]>(
      await call('portal', 'GET', `${ADMIN}/maintenance-windows`),
    );
    expect(list.some((item) => item.id === created.id)).toBe(false);
    expect(sink.events.some((event) => event.action === 'operations.maintenance.created')).toBe(
      true,
    );
  });

  // ==============================================================================================
  // Thresholds
  // ==============================================================================================

  it('lists every alert with normal and exam thresholds and changes them without a deployment', async () => {
    const profiles = data<{
      items: { alertKey: string; rows: { mode: string; level: string; threshold: number }[] }[];
      examWindowActive: boolean;
    }>(await call('portal', 'GET', `${ADMIN}/alert-profiles`));
    const p95 = profiles.items.find((item) => item.alertKey === 'api_p95_latency');
    expect(p95?.rows).toHaveLength(6);
    // The defaults of the ticket (500 ms normal, 400 ms exam) unless an earlier run edited them.
    const normalWarning = p95?.rows.find((row) => row.mode === 'normal' && row.level === 'warning');
    const examWarning = p95?.rows.find((row) => row.mode === 'exam' && row.level === 'warning');
    expect(normalWarning?.threshold).toBe(500);
    expect(examWarning?.threshold).toBeLessThanOrEqual(normalWarning?.threshold ?? 0);

    const updated = data<typeof profiles>(
      await call('portal', 'PUT', `${ADMIN}/alert-profiles`, {
        items: [{ alertKey: 'api_p95_latency', mode: 'exam', level: 'warning', threshold: 350 }],
      }),
    );
    expect(
      updated.items
        .find((item) => item.alertKey === 'api_p95_latency')
        ?.rows.find((row) => row.mode === 'exam' && row.level === 'warning')?.threshold,
    ).toBe(350);
    expect(await metrics.render()).toMatch(
      /oes_alert_threshold\{[^}]*alert="api_p95_latency"[^}]*level="warning"[^}]*mode="exam"[^}]*\} 350/,
    );
    expect(sink.events.some((event) => event.action === 'operations.alert-profiles.updated')).toBe(
      true,
    );
  });

  it('rejects thresholds that do not rise from warning to critical (fall for "below" alerts)', async () => {
    const above = await call('portal', 'PUT', `${ADMIN}/alert-profiles`, {
      items: [{ alertKey: 'api_p95_latency', mode: 'normal', level: 'warning', threshold: 99_999 }],
    });
    expect(above.statusCode).toBe(400);
    const below = await call('portal', 'PUT', `${ADMIN}/alert-profiles`, {
      items: [
        {
          alertKey: 'certificate_days_remaining',
          mode: 'normal',
          level: 'critical',
          threshold: 99,
        },
      ],
    });
    expect(below.statusCode).toBe(400);
    const unknown = await call('portal', 'PUT', `${ADMIN}/alert-profiles`, {
      items: [{ alertKey: 'does_not_exist', mode: 'normal', level: 'warning', threshold: 1 }],
    });
    expect(unknown.statusCode).toBe(400);
  });

  // ==============================================================================================
  // Exam windows, readiness and the dashboard
  // ==============================================================================================

  it('follows a published exam through preparation, runs the readiness checklist and turns the exam profile on', async () => {
    const soon = await createExam(30, 120); // starts in 30 minutes: inside the 60-minute preparation
    const later = await createExam(60 * 24 * 3, 120); // three days away
    const { windows } = operationsContext(app.deps);
    expect(await windows.sync()).toBeGreaterThanOrEqual(1);

    const list = data<{
      items: {
        examId: string;
        state: string;
        profileOn: boolean;
        readiness: { overall: string } | null;
      }[];
      examWindowActive: boolean;
    }>(await call('portal', 'GET', `${ADMIN}/exam-windows`));
    const near = list.items.find((item) => item.examId === soon);
    expect(near?.state).toBe('PREPARING');
    expect(near?.profileOn).toBe(true);
    expect(near?.readiness).not.toBeNull(); // the checklist ran when preparation began
    expect(list.items.find((item) => item.examId === later)?.state).toBe('SCHEDULED');
    expect(list.examWindowActive).toBe(true);

    await operationsContext(app.deps).publisher.refresh(true);
    const text = await metrics.render();
    expect(text).toMatch(/oes_exam_window_active\{[^}]*\} 1/);
    // PREPARING, or ACTIVE when an exam of an earlier run on this database is running.
    expect(text).toMatch(/oes_exam_window_info\{[^}]*state="(PREPARING|ACTIVE)"[^}]*\} 1/);
    expect(text).toMatch(/oes_exam_window_info\{[^}]*state="NONE"[^}]*\} 0/);
    expect(
      sink.events.some(
        (event) =>
          event.action === 'operations.exam-window.state-changed' && event.actor.type === 'system',
      ),
    ).toBe(true);

    // A shorter preparation moves the exam back to SCHEDULED, and the profile off.
    const changed = data<{ state: string; profileOn: boolean; prepMinutes: number }>(
      await call('portal', 'PUT', `${ADMIN}/exam-windows/${soon}`, { prepMinutes: 10 }),
    );
    expect(changed.state).toBe('SCHEDULED');
    expect(changed.profileOn).toBe(false);
    expect(changed.prepMinutes).toBe(10);
    const off = data<{
      examWindowActive: boolean;
      items: { examId: string; profileOn: boolean }[];
    }>(await call('portal', 'GET', `${ADMIN}/exam-windows`));
    expect(off.items.find((item) => item.examId === soon)?.profileOn).toBe(false);
    // The flag follows every window on this database: ours no longer keeps it on.
    expect(off.examWindowActive).toBe(off.items.some((item) => item.profileOn));

    // Disabling a window keeps the normal profile too.
    const disabled = data<{ enabled: boolean }>(
      await call('portal', 'PUT', `${ADMIN}/exam-windows/${later}`, { enabled: false }),
    );
    expect(disabled.enabled).toBe(false);
    expect(
      (await call('portal', 'PUT', `${ADMIN}/exam-windows/${randomUUID()}`, { enabled: false }))
        .statusCode,
    ).toBe(404);
    expect((await call('school', 'GET', `${ADMIN}/exam-windows`)).statusCode).toBe(403);
  });

  it('runs the readiness checklist on demand and returns safe, timed results', async () => {
    const run = data<{
      id: string;
      overall: string;
      source: string;
      results: { name: string; status: string; message: string; durationMs: number }[];
    }>(await call('portal', 'POST', `${ADMIN}/readiness/run`, {}));
    const names = run.results.map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'api',
        'postgresql',
        'redis',
        'queue',
        'workers',
        'object-storage',
        'cdn',
        'payment-service',
        'notification-service',
        'tls-certificates',
        'capacity',
      ]),
    );
    expect(run.results.find((item) => item.name === 'postgresql')?.status).toBe('ok');
    expect(run.results.find((item) => item.name === 'redis')?.status).toBe('skipped');
    expect(run.results.every((item) => item.durationMs >= 0 && item.message.length > 0)).toBe(true);
    expect(JSON.stringify(run)).not.toMatch(/postgres(ql)?:\/\//i);
    expect(run.source).toBe('MANUAL');
    const latest = data<{ latest: { id: string } | null }>(
      await call('portal', 'GET', `${ADMIN}/readiness/latest`),
    );
    expect(latest.latest?.id).toBe(run.id);
    expect(
      (await call('portal', 'POST', `${ADMIN}/readiness/run`, { examId: randomUUID() })).statusCode,
    ).toBe(404);
    expect(sink.events.some((event) => event.action === 'operations.readiness.run')).toBe(true);
  });

  it('serves the exam operations dashboard with aggregates only', async () => {
    const board = data<{
      environment: string;
      range: string;
      window: { state: string; active: boolean };
      sessions: { activeStudents: number; activeAttempts: number; byLevel: Record<string, number> };
      rates: Record<string, number | null>;
      failures: Record<string, number | null>;
      api: Record<string, number | null>;
      queues: { name: string; depth: number | null; dlq: number }[];
      evaluationBacklog: number;
      proctorBacklog: number;
      database: { available: boolean };
      redis: { status: string };
      process: { cpuPercent: number | null; memoryPercent: number | null };
      workers: unknown[];
    }>(await call('portal', 'GET', `${ADMIN}/exam-dashboard?range=1h`));
    expect(board.range).toBe('1h');
    expect(board.database.available).toBe(true);
    expect(board.redis.status).toBe('disabled');
    expect(board.sessions.activeAttempts).toBeGreaterThanOrEqual(0);
    expect(Object.keys(board.sessions.byLevel)).toEqual(
      expect.arrayContaining(['LEVEL_1', 'LEVEL_2', 'LEVEL_3']),
    );
    expect(board.queues.map((queue) => queue.name)).toContain('exam.evaluation');
    expect(board.evaluationBacklog).toBeGreaterThanOrEqual(0);
    expect(board.process.memoryPercent).toBeGreaterThan(0);
    expect(typeof board.window.active).toBe('boolean');
    for (const key of ['startsPerMinute', 'answersSavedPerMinute', 'submissionsPerMinute']) {
      expect(key in board.rates).toBe(true);
    }
    // Aggregates only: nothing personal can be in the document.
    expect(JSON.stringify(board)).not.toMatch(/@example\.com|attemptId|studentId|answer"/);
    expect((await call('portal', 'GET', `${ADMIN}/exam-dashboard?range=9d`)).statusCode).toBe(400);
    expect((await call('portal', 'GET', `${ADMIN}/exam-dashboard?examId=nope`)).statusCode).toBe(
      400,
    );
  });

  it('counts running exam attempts from server state and nothing else', async () => {
    const { repo } = operationsContext(app.deps);
    const before = await repo.activeSessions(database.db);
    expect(before.byLevel.LEVEL_1).toBeGreaterThanOrEqual(0);
    expect(typeof before.students).toBe('number');
  });

  it('exports the open alert and incident counts as gauges', async () => {
    const text = await metrics.render();
    expect(text).toMatch(/ops_alerts_active\{[^}]*severity="P1"[^}]*\} \d+/);
    expect(text).toMatch(/ops_incidents_open\{[^}]*severity="P0"[^}]*\} \d+/);
    expect(text).toMatch(/ops_webhook_received_total\{[^}]*result="ok"[^}]*\} \d+/);
    expect(text).toMatch(/ops_webhook_received_total\{[^}]*result="unauthorized"[^}]*\} \d+/);
  });
});

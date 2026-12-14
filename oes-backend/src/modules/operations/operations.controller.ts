import { createHash, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';
import { M } from '../../observability/metric-names.js';

import { OperationsRepository, type ReadinessRow } from './operations.repository.js';
import {
  acknowledgeBodySchema,
  alertDetailSchema,
  alertListQuerySchema,
  alertListSchema,
  alertmanagerBodySchema,
  alertParamsSchema,
  alertProfilesBodySchema,
  alertProfilesSchema,
  alertStatusBodySchema,
  alertSummaryQuerySchema,
  alertSummarySchema,
  createIncidentBodySchema,
  examDashboardQuerySchema,
  examDashboardSchema,
  examWindowBodySchema,
  examWindowListQuerySchema,
  examWindowListSchema,
  examWindowParamsSchema,
  examWindowSchema,
  incidentDetailSchema,
  incidentListQuerySchema,
  incidentListSchema,
  incidentNoteBodySchema,
  incidentParamsSchema,
  maintenanceBodySchema,
  maintenanceListSchema,
  maintenanceParamsSchema,
  maintenancePatchBodySchema,
  maintenanceSchema,
  operatorsSchema,
  readinessLatestSchema,
  readinessRunBodySchema,
  readinessSchema,
  updateIncidentBodySchema,
  webhookResultSchema,
} from './operations.schemas.js';
import { OperationsService } from './operations.service.js';
import { OperationsDashboardService } from './operations-dashboard.service.js';
import { OperationsReadinessService } from './operations-readiness.service.js';
import {
  OperationsMetricsPublisher,
  OperationsWindowService,
} from './operations-window.service.js';

/** Everything the operations module shares inside one application (one set of caches). */
export interface OperationsContext {
  readonly repo: OperationsRepository;
  readonly service: OperationsService;
  readonly windows: OperationsWindowService;
  readonly readiness: OperationsReadinessService;
  readonly dashboard: OperationsDashboardService;
  readonly publisher: OperationsMetricsPublisher;
}

const contexts = new WeakMap<AppDependencies, OperationsContext>();

export function operationsContext(deps: AppDependencies): OperationsContext {
  const existing = contexts.get(deps);
  if (existing) return existing;
  const repo = new OperationsRepository();
  const readiness = new OperationsReadinessService(deps, repo);
  const windows = new OperationsWindowService(deps, repo, readiness);
  const service = new OperationsService(deps, repo, () => windows.profileActive());
  const dashboard = new OperationsDashboardService(deps, windows, repo);
  const publisher = new OperationsMetricsPublisher(deps, repo, service, windows);
  const context = { repo, service, windows, readiness, dashboard, publisher };
  contexts.set(deps, context);
  // The gauges (thresholds, exam-window mode, maintenance) are refreshed when /metrics is scraped.
  if (deps.config.observability.metrics.enabled) {
    publisher.register();
    dashboard.register();
  }
  return context;
}

const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };
const noStore = (response: { setHeader(name: string, value: string): unknown }) =>
  response.setHeader('Cache-Control', 'private, no-store');

const readinessDto = (row: ReadinessRow) => ({
  id: row.id,
  examId: row.exam_id,
  startedAt: row.started_at.toISOString(),
  completedAt: row.completed_at ? row.completed_at.toISOString() : null,
  overall: row.overall,
  source: row.source,
  results: row.results,
});

/**
 * Alerts, incidents, maintenance, thresholds, exam windows, readiness and the exam operations
 * dashboard for administrators: `/api/v1/admin/operations` (docs/alerting-operations-api.md).
 * Reads need `operations:read`, every change `operations:manage`; every change is audited. These
 * routes are not on the path of any exam request.
 */
export function operationsAdminController(api: ApiRouter, deps: AppDependencies): void {
  const { service, windows, readiness, dashboard, publisher } = operationsContext(deps);
  const tags = ['operations'];
  const canRead = requireAccess({ allPermissions: ['operations:read'] });
  const canManage = requireAccess({ allPermissions: ['operations:read', 'operations:manage'] });
  const none = z.object({});

  // --- alerts ---------------------------------------------------------------------------------------
  api.get(
    '/alerts/summary',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Active alerts by severity, status and service',
        query: alertSummaryQuerySchema,
        response: { 200: dataResponseSchema(alertSummarySchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.alertSummary(request.query));
    },
  );

  api.get(
    '/alerts',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Alerts with filters',
        query: alertListQuerySchema,
        response: { 200: dataResponseSchema(alertListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.listAlerts(request.query));
    },
  );

  api.get(
    '/alerts/:alertId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One alert with its history and incident',
        params: alertParamsSchema,
        response: { 200: dataResponseSchema(alertDetailSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.getAlert(request.params.alertId));
    },
  );

  api.post(
    '/alerts/:alertId/acknowledge',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Acknowledge an alert',
        params: alertParamsSchema,
        body: acknowledgeBodySchema,
        response: { 200: dataResponseSchema(alertDetailSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.setAlertStatus(
          await authenticate(request),
          request.params.alertId,
          'ACKNOWLEDGED',
          request.body.note,
        ),
      ),
  );

  api.post(
    '/alerts/:alertId/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Move an alert along TRIGGERED, ACKNOWLEDGED, INVESTIGATING, MITIGATED, RESOLVED',
        description: '409 INVALID_STATUS_TRANSITION for a backward move. A repeat is a no-op.',
        params: alertParamsSchema,
        body: alertStatusBodySchema,
        response: { 200: dataResponseSchema(alertDetailSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.setAlertStatus(
          await authenticate(request),
          request.params.alertId,
          request.body.status,
          request.body.note,
        ),
      ),
  );

  // --- incidents ------------------------------------------------------------------------------------
  api.get(
    '/incidents',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Incidents with filters',
        query: incidentListQuerySchema,
        response: { 200: dataResponseSchema(incidentListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.listIncidents(request.query));
    },
  );

  api.get(
    '/incidents/:incidentId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One incident with its timeline and alerts',
        params: incidentParamsSchema,
        response: { 200: dataResponseSchema(incidentDetailSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.getIncident(request.params.incidentId));
    },
  );

  api.post(
    '/incidents',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Open an incident (from an alert or by hand)',
        body: createIncidentBodySchema,
        response: { 201: dataResponseSchema(incidentDetailSchema), ...errors },
      },
    },
    async (request, response) => {
      response.status(201);
      return ok(await service.createIncident(await authenticate(request), request.body));
    },
  );

  api.put(
    '/incidents/:incidentId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Update an incident: status, owner, root cause, resolution, follow-ups, Jira key',
        description:
          'Status moves forward only. Reopening a RESOLVED incident (to INVESTIGATING) needs a note.',
        params: incidentParamsSchema,
        body: updateIncidentBodySchema,
        response: { 200: dataResponseSchema(incidentDetailSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.updateIncident(
          await authenticate(request),
          request.params.incidentId,
          request.body,
        ),
      ),
  );

  api.post(
    '/incidents/:incidentId/notes',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Add a note to the incident timeline',
        params: incidentParamsSchema,
        body: incidentNoteBodySchema,
        response: { 200: dataResponseSchema(incidentDetailSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.addIncidentNote(
          await authenticate(request),
          request.params.incidentId,
          request.body.note,
        ),
      ),
  );

  api.get(
    '/operators',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Administrators an incident can be assigned to',
        query: none,
        response: { 200: dataResponseSchema(operatorsSchema), ...errors },
      },
    },
    async (_request, response) => {
      noStore(response);
      return ok(await service.operators());
    },
  );

  // --- maintenance windows -----------------------------------------------------------------------------
  api.get(
    '/maintenance-windows',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Planned maintenance windows',
        query: none,
        response: { 200: dataResponseSchema(maintenanceListSchema), ...errors },
      },
    },
    async (_request, response) => {
      noStore(response);
      return ok(await service.listMaintenance());
    },
  );

  api.post(
    '/maintenance-windows',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Plan a maintenance window (expected alerts of the scope are suppressed)',
        description:
          'Security alerts and critical availability alerts are never suppressed. Normal alerting resumes at the end.',
        body: maintenanceBodySchema,
        response: { 201: dataResponseSchema(maintenanceSchema), ...errors },
      },
    },
    async (request, response) => {
      response.status(201);
      const created = await service.createMaintenance(await authenticate(request), request.body);
      await publisher.refresh(true);
      return ok(created);
    },
  );

  api.put(
    '/maintenance-windows/:windowId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change or cancel a maintenance window',
        params: maintenanceParamsSchema,
        body: maintenancePatchBodySchema,
        response: { 200: dataResponseSchema(maintenanceSchema), ...errors },
      },
    },
    async (request) => {
      const updated = await service.updateMaintenance(request.params.windowId, request.body);
      await publisher.refresh(true);
      return ok(updated);
    },
  );

  api.delete(
    '/maintenance-windows/:windowId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Delete a maintenance window that is not running',
        params: maintenanceParamsSchema,
        response: { 204: z.undefined(), ...errors },
      },
    },
    async (request, response) => {
      await service.deleteMaintenance(request.params.windowId);
      await publisher.refresh(true);
      response.status(204);
      return undefined;
    },
  );

  // --- alert profiles -------------------------------------------------------------------------------------
  api.get(
    '/alert-profiles',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The configurable thresholds of every alert, normal and exam mode',
        query: none,
        response: { 200: dataResponseSchema(alertProfilesSchema), ...errors },
      },
    },
    async (_request, response) => {
      noStore(response);
      return ok(await service.getProfiles());
    },
  );

  api.put(
    '/alert-profiles',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change alert thresholds (no deployment needed)',
        description:
          'Thresholds of a mode must rise from warning to critical (fall for "below" alerts). The new values reach Prometheus at its next scrape.',
        body: alertProfilesBodySchema,
        response: { 200: dataResponseSchema(alertProfilesSchema), ...errors },
      },
    },
    async (request) => {
      const result = await service.updateProfiles(await authenticate(request), request.body.items);
      await publisher.refresh(true);
      return ok(result);
    },
  );

  // --- exam windows ---------------------------------------------------------------------------------------
  api.get(
    '/exam-windows',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Exam-window monitoring: the scheduled windows and their state',
        query: examWindowListQuerySchema,
        response: { 200: dataResponseSchema(examWindowListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await windows.list(request.query.state));
    },
  );

  api.put(
    '/exam-windows/:examId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change the preparation, grace period or profile of an exam window',
        params: examWindowParamsSchema,
        body: examWindowBodySchema,
        response: { 200: dataResponseSchema(examWindowSchema), ...errors },
      },
    },
    async (request) => {
      const updated = await windows.update(
        await authenticate(request),
        request.params.examId,
        request.body,
      );
      await publisher.refresh(true);
      return ok(updated);
    },
  );

  // --- readiness ---------------------------------------------------------------------------------------------
  api.post(
    '/readiness/run',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Run the pre-exam readiness checklist now',
        body: readinessRunBodySchema,
        response: { 200: dataResponseSchema(readinessSchema), ...errors },
      },
    },
    async (request) => {
      const { id } = await readiness.run(await authenticate(request), {
        examId: request.body.examId,
        source: 'MANUAL',
      });
      const row = await readiness.latest(request.body.examId);
      if (!row || row.id !== id) throw new AppError('INTERNAL_ERROR');
      return ok(readinessDto(row));
    },
  );

  api.get(
    '/readiness/latest',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The latest readiness run',
        query: z.object({ examId: z.uuid().optional() }),
        response: { 200: dataResponseSchema(readinessLatestSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      const row = await readiness.latest(request.query.examId);
      return ok({ latest: row ? readinessDto(row) : null });
    },
  );

  // --- exam operations dashboard ----------------------------------------------------------------------------------
  api.get(
    '/exam-dashboard',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Real-time exam operations dashboard (aggregates only)',
        query: examDashboardQuerySchema,
        response: { 200: dataResponseSchema(examDashboardSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await dashboard.build(request.query));
    },
  );
}

const sameToken = (presented: string, expected: string): boolean =>
  timingSafeEqual(
    createHash('sha256').update(presented).digest(),
    createHash('sha256').update(expected).digest(),
  );

const WEBHOOK_MAX_BYTES = 256 * 1024;

/**
 * `POST /api/v1/operations/alertmanager-webhook`: where Alertmanager reports firing and resolved
 * alerts. Not session authenticated: a shared bearer secret (ALERT_WEBHOOK_TOKEN) opens it, and
 * without one configured it answers 404. It stores only allow-listed, sanitized fields and is never
 * on the path of an exam request.
 */
export function operationsWebhookController(api: ApiRouter, deps: AppDependencies): void {
  const { service } = operationsContext(deps);
  const limit = createRateLimiter({
    windowMs: 60_000,
    max: deps.config.operations.webhookRateLimitPerMinute,
  });

  api.post(
    '/',
    {
      // PUBLIC route: protected by the bearer token below, checked before the body is read.
      preHandler: [limit],
      schema: {
        tags: ['operations'],
        summary: 'Alertmanager webhook (firing and resolved alerts)',
        response: { 200: dataResponseSchema(webhookResultSchema), ...errors },
      },
    },
    async (request) => {
      const token = deps.config.operations.webhookToken;
      if (!token) throw new AppError('NOT_FOUND');
      const header = request.headers.authorization ?? '';
      const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!presented || !sameToken(presented, token)) {
        deps.metrics.increment(M.opsWebhookReceived, { result: 'unauthorized' });
        throw new AppError('UNAUTHENTICATED');
      }
      if (Number(request.headers['content-length'] ?? 0) > WEBHOOK_MAX_BYTES) {
        deps.metrics.increment(M.opsWebhookReceived, { result: 'invalid' });
        throw new AppError('PAYLOAD_TOO_LARGE');
      }
      const parsed = alertmanagerBodySchema.safeParse(request.body);
      if (!parsed.success) {
        deps.metrics.increment(M.opsWebhookReceived, { result: 'invalid' });
        throw new AppError('VALIDATION_FAILED', {
          details: [{ field: 'alerts', issue: 'Expected an Alertmanager webhook body.' }],
        });
      }
      const result = await service.ingestWebhook(parsed.data);
      deps.metrics.increment(M.opsWebhookReceived, { result: 'ok' });
      return ok(result);
    },
  );
}

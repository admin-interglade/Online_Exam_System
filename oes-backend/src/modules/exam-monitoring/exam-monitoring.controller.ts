import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { instrumentExamMonitoring } from '../../observability/exam-instrumentation.js';
import { examRunnerService, sessionOf } from '../exam-runner/index.js';

import {
  attemptParamsSchema,
  eventDetailSchema,
  eventParamsSchema,
  evidenceSchema,
  integritySchema,
  monitoringConfigSchema,
  resumePausedBodySchema,
  resumePausedResultSchema,
  reviewQueueItemSchema,
  reviewQueueQuerySchema,
  snapshotBodySchema,
  snapshotParamsSchema,
  snapshotResultSchema,
  timelineQuerySchema,
  timelineSchema,
} from './exam-monitoring.schemas.js';
import { ExamMonitoringService } from './exam-monitoring.service.js';

const security = [{ sessionCookie: [] }];
const tags = ['exam-monitoring'];

export function examMonitoringService(deps: AppDependencies): ExamMonitoringService {
  return instrumentExamMonitoring(
    new ExamMonitoringService({
      db: deps.db,
      audit: deps.audit,
      settings: deps.tenantSettings,
      storage: deps.integrations.storage,
      faceAnalysis: deps.integrations.faceAnalysis,
      faceMatch: deps.integrations.faceMatch,
      runner: examRunnerService(deps),
      timeZone: deps.config.publicSite.timeZone,
    }),
  );
}

/**
 * Webcam monitoring of the student's own running attempt:
 * `/api/v1/student/exam-attempts/:attemptId/{monitoring,snapshots}` (docs/exam-monitoring-api.md).
 */
export function examMonitoringController(api: ApiRouter, deps: AppDependencies): void {
  const service = examMonitoringService(deps);
  const canTake = requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] });

  api.get(
    '/:attemptId/monitoring',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Webcam and audio monitoring settings of a running attempt',
        params: attemptParamsSchema,
        response: {
          200: dataResponseSchema(monitoringConfigSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.config(
          await authenticate(request),
          request.params.attemptId,
          sessionOf(request),
        ),
      );
    },
  );

  api.post(
    '/:attemptId/snapshots',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Upload a webcam snapshot (idempotent per snapshotId); analyzed by the server',
        params: attemptParamsSchema,
        body: snapshotBodySchema,
        response: {
          200: dataResponseSchema(snapshotResultSchema),
          201: dataResponseSchema(snapshotResultSchema),
          202: dataResponseSchema(snapshotResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { result, created } = await service.uploadSnapshot(
        await authenticate(request),
        request.params.attemptId,
        request.body,
        sessionOf(request),
      );
      // 201 stored, 200 a retry of a stored snapshot, 202 accepted and dropped (limit reached).
      response.status(created ? 201 : result.recorded ? 200 : 202);
      return ok(result);
    },
  );
}

/**
 * Reviewer access to the monitoring evidence of an attempt:
 * `/api/v1/proctor/exam-attempts/:attemptId/{evidence,events,events/:eventId,
 * snapshots/:snapshotId/image}` (docs/proctoring-events-api.md). Needs
 * `proctoring:read`, scoped to the reviewer's organization (and school for a school admin).
 */
export function examMonitoringReviewController(api: ApiRouter, deps: AppDependencies): void {
  const service = examMonitoringService(deps);
  const canRead = requireAccess({
    allPermissions: ['proctoring:read'],
    anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN, ROLES.SCHOOL_ADMIN],
  });
  // Lifting a rule's pause is a proctoring action, like a forced submission.
  const canAct = requireAccess({
    allPermissions: ['attempts:force-submit'],
    anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Attempts flagged for review or paused by a proctoring rule',
        query: reviewQueueQuerySchema,
        response: {
          200: paginatedResponseSchema(reviewQueueItemSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { items, total } = await service.reviewQueue(
        await authenticate(request),
        request.query,
      );
      return paginated(items, buildPageMeta(request.query, total));
    },
  );

  api.get(
    '/:attemptId/integrity',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Integrity score, rules and rule evaluations of an attempt (audited)',
        description:
          'The score starts at 100 and each event takes its rule weight off. Each threshold is evaluated once per attempt: APPLIED, or SKIPPED with the reason (the attempt had ended, was already paused or submitted).',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(integritySchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.integrity(await authenticate(request), request.params.attemptId));
    },
  );

  api.post(
    '/:attemptId/resume-paused',
    {
      preHandler: canAct,
      schema: {
        tags,
        security,
        summary: 'Let an attempt paused by a proctoring rule continue (audited)',
        description:
          'The deadline moves by the time spent paused. 409 ATTEMPT_NOT_PAUSED when the attempt is not paused or no longer running.',
        params: attemptParamsSchema,
        body: resumePausedBodySchema,
        response: {
          200: dataResponseSchema(resumePausedResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.resumePaused(
          await authenticate(request),
          request.params.attemptId,
          request.body,
        ),
      );
    },
  );

  api.get(
    '/:attemptId/evidence',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Proctoring events and webcam snapshots of an attempt (audited)',
        description:
          'Automated detections (no face, multiple faces, face turned away, potential face mismatch, audio activity) are review signals with a confidence, never proof of misconduct.',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(evidenceSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.evidence(await authenticate(request), request.params.attemptId));
    },
  );

  api.get(
    '/:attemptId/events',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The proctoring event timeline of an attempt, filtered and paged (audited)',
        description:
          'Filters: types and severities (comma-separated), source, violationsOnly, from/to (occurred time). Oldest first; pass nextCursor as cursor for the next page.',
        params: attemptParamsSchema,
        query: timelineQuerySchema,
        response: { 200: dataResponseSchema(timelineSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.timeline(
          await authenticate(request),
          request.params.attemptId,
          request.query,
        ),
      );
    },
  );

  api.get(
    '/:attemptId/events/:eventId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One proctoring event with its snapshot evidence (audited)',
        params: eventParamsSchema,
        response: { 200: dataResponseSchema(eventDetailSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.eventDetail(
          await authenticate(request),
          request.params.attemptId,
          request.params.eventId,
        ),
      );
    },
  );

  api.get(
    '/:attemptId/snapshots/:snapshotId/image',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The stored image of a snapshot (audited; 404 after retention)',
        params: snapshotParamsSchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      const image = await service.snapshotImage(
        await authenticate(request),
        request.params.attemptId,
        request.params.snapshotId,
      );
      response.setHeader('Content-Type', image.contentType);
      response.setHeader('Content-Disposition', 'inline');
      // The admin frontend runs on another origin; the route needs a reviewer's session.
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      response.setHeader('Cache-Control', 'private, no-store');
      response.send(Buffer.from(image.body));
      return undefined;
    },
  );
}

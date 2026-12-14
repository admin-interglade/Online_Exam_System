import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { examEvaluationService } from '../exam-evaluation/exam-evaluation.controller.js';
import { leaderboardService } from '../leaderboard/leaderboard.controller.js';

import {
  attemptParamsSchema,
  attemptReviewSchema,
  examParamsSchema,
  publicationSchema,
  publicationStatusSchema,
  publishBodySchema,
  readinessQuerySchema,
  readinessSchema,
  reviewDecisionBodySchema,
  reviewDecisionResultSchema,
  reviewListQuerySchema,
  reviewListSchema,
  reviewOptionsSchema,
  reviewSummarySchema,
  scheduleBodySchema,
} from './result-review.schemas.js';
import { ResultReviewService } from './result-review.service.js';

export function resultReviewService(deps: AppDependencies): ResultReviewService {
  return new ResultReviewService({
    db: deps.db,
    audit: deps.audit,
    evaluation: examEvaluationService(deps),
    leaderboard: leaderboardService(deps),
    logger: deps.logger.child({ component: 'result-review' }),
    timeZone: deps.config.publicSite.timeZone,
    publicBaseUrl: deps.config.admitCards.publicBaseUrl,
  });
}

/**
 * Portal and Organization Admins only (`results:publish` is theirs alone in the permission
 * matrix). School Admins hold `results:read` but never reach these organization-wide routes.
 */
const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };
const tags = ['result-review'];

function guards() {
  return {
    canRead: requireAccess({ allPermissions: ['results:read'], anyRole: CENTRAL }),
    canDecide: requireAccess({
      allPermissions: ['results:read', 'results:publish'],
      anyRole: CENTRAL,
    }),
  };
}

/** `/api/v1/admin/exams/:examId/results/...` (docs/result-review-api.md). */
export function resultReviewExamController(api: ApiRouter, deps: AppDependencies): void {
  const service = resultReviewService(deps);
  const { canRead, canDecide } = guards();

  api.get(
    '/:examId/results/review-summary',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Exam-level review statistics, score distribution and publication stage',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(reviewSummarySchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.summary(await authenticate(request), request.params.examId));
    },
  );

  api.get(
    '/:examId/results/review',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Attempts and results to review, filtered and paginated on the server',
        params: examParamsSchema,
        query: reviewListQuerySchema,
        response: { 200: dataResponseSchema(reviewListSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.list(await authenticate(request), request.params.examId, request.query),
      );
    },
  );

  api.get(
    '/:examId/results/review/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Categories and schools of the exam attempts, for the review filters',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(reviewOptionsSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.options(await authenticate(request), request.params.examId));
    },
  );

  api.get(
    '/:examId/results/publication-readiness',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Whether a scope (whole exam or categories) can be published now, and why not',
        params: examParamsSchema,
        query: readinessQuerySchema,
        response: { 200: dataResponseSchema(readinessSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.readiness(await authenticate(request), request.params.examId, request.query),
      );
    },
  );

  api.post(
    '/:examId/results/publish',
    {
      preHandler: canDecide,
      schema: {
        tags,
        security,
        summary:
          'Publish the results of the exam or of categories (now, or scheduled with publishAt)',
        description:
          '409 PUBLISH_VALIDATION_FAILED with the blocking reasons (pending review, evaluation, ranking). ' +
          'When nothing is left to publish in the scope, answers the latest publication with alreadyPublished: true.',
        params: examParamsSchema,
        body: publishBodySchema,
        response: { 200: dataResponseSchema(publicationSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.publish(await authenticate(request), request.params.examId, request.body)),
  );

  api.post(
    '/:examId/results/publication-schedule',
    {
      preHandler: canDecide,
      schema: {
        tags,
        security,
        summary:
          'Schedule the publication for a future time (validated now and again when it runs)',
        description:
          '409 PUBLICATION_ALREADY_SCHEDULED when one is waiting; 409 PUBLISH_VALIDATION_FAILED when the scope is not ready.',
        params: examParamsSchema,
        body: scheduleBodySchema,
        response: { 201: dataResponseSchema(publicationSchema), ...errors },
      },
    },
    async (request, response) => {
      response.status(201);
      return ok(
        await service.schedule(await authenticate(request), request.params.examId, request.body),
      );
    },
  );

  api.delete(
    '/:examId/results/publication-schedule',
    {
      preHandler: canDecide,
      schema: {
        tags,
        security,
        summary: 'Cancel the scheduled publication (409 PUBLICATION_NOT_SCHEDULED when none)',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(publicationSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.cancelSchedule(await authenticate(request), request.params.examId)),
  );

  api.get(
    '/:examId/results/publication-status',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary:
          'Current publication, pending schedule, history and eligible/withheld/disqualified totals',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(publicationStatusSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.publicationStatus(await authenticate(request), request.params.examId),
      );
    },
  );
}

/** `/api/v1/admin/exam-attempts/:attemptId/...` (docs/result-review-api.md). */
export function resultReviewAttemptController(api: ApiRouter, deps: AppDependencies): void {
  const service = resultReviewService(deps);
  const { canRead, canDecide } = guards();

  api.get(
    '/:attemptId/result-review',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary:
          "One attempt's result, proctoring flags, allowed decisions and review history (audited)",
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(attemptReviewSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.attemptReview(await authenticate(request), request.params.attemptId));
    },
  );

  api.post(
    '/:attemptId/review',
    {
      preHandler: canDecide,
      schema: {
        tags,
        security,
        summary: 'APPROVE, WITHHOLD or DISQUALIFY the result (reason required for the last two)',
        description:
          '409 REVIEW_TRANSITION_NOT_ALLOWED when the current status does not allow it; ' +
          '409 RESULT_NOT_EVALUATED before evaluation.',
        params: attemptParamsSchema,
        body: reviewDecisionBodySchema,
        response: { 200: dataResponseSchema(reviewDecisionResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.decide(await authenticate(request), request.params.attemptId, request.body)),
  );
}

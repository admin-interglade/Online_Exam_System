import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  activityBodySchema,
  activityResultSchema,
  generateBodySchema,
  generateResultSchema,
  materialParamsSchema,
  materialsQuerySchema,
  materialsResponseSchema,
  planQuerySchema,
  planSummarySchema,
  planViewSchema,
  practiceRecommendationSchema,
  practiceTestParamsSchema,
  progressHistoryItemSchema,
  progressHistoryQuerySchema,
  progressSchema,
  refreshResultSchema,
  startPracticeResultSchema,
  topicViewSchema,
} from './improvement-plan.schemas.js';
import { ImprovementPlanService } from './improvement-plan.service.js';

export function improvementPlanService(deps: AppDependencies): ImprovementPlanService {
  return new ImprovementPlanService({
    db: deps.db,
    audit: deps.audit,
    settings: deps.tenantSettings,
    timeZone: deps.config.publicSite.timeZone,
    publicOrganizationId: deps.config.publicSite.organizationId ?? null,
    logger: deps.logger.child({ component: 'improvement-plan' }),
  });
}

const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, 422: errorResponseSchema, ...standardErrorResponses };

/**
 * The student's improvement plan: `/api/v1/student/...` (docs/improvement-plan-api.md). Student
 * role and `improvement-plan:view`; every read is scoped to the signed-in student, another
 * student's plan or attempt is a 404. Nothing is cached by the browser.
 */
export function improvementPlanController(api: ApiRouter, deps: AppDependencies): void {
  const service = improvementPlanService(deps);
  const tags = ['improvement-plan'];
  const guard = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: ['improvement-plan:view'],
  });
  const personal = (response: { setHeader(name: string, value: string): unknown }) =>
    response.setHeader('Cache-Control', 'private, no-store');

  api.get(
    '/improvement-plan',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'The improvement plan (the active one, or `planId`)',
        query: planQuerySchema,
        response: { 200: dataResponseSchema(planViewSchema), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      const principal = await authenticate(request);
      return ok(await service.getPlan(principal.userId, request.query.planId));
    },
  );

  api.get(
    '/improvement-plan/plans',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Every plan of the student, newest first',
        response: { 200: dataResponseSchema(planSummarySchema.array()), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.listPlans((await authenticate(request)).userId));
    },
  );

  api.post(
    '/improvement-plan/generate',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Create (or read) the plan of an own NOT_QUALIFIED Level 1 attempt (idempotent)',
        body: generateBodySchema,
        response: {
          200: dataResponseSchema(generateResultSchema),
          201: dataResponseSchema(generateResultSchema),
          ...errors,
        },
      },
    },
    async (request, response) => {
      personal(response);
      const { httpStatus, ...result } = await service.generate(
        (await authenticate(request)).userId,
        request.body.attemptId,
      );
      response.status(httpStatus);
      return ok(result);
    },
  );

  api.get(
    '/improvement-plan/topics',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Priority topics with scores and progress',
        query: planQuerySchema,
        response: { 200: dataResponseSchema(topicViewSchema.array()), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.topics((await authenticate(request)).userId, request.query.planId));
    },
  );

  api.get(
    '/improvement-plan/materials',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Recommended study materials (only those the student may see)',
        query: materialsQuerySchema,
        response: { 200: materialsResponseSchema, ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      const result = await service.materials((await authenticate(request)).userId, request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/improvement-plan/materials/:materialId/activity',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Record opening, starting or completing a recommended material',
        params: materialParamsSchema,
        query: planQuerySchema,
        body: activityBodySchema,
        response: { 200: dataResponseSchema(activityResultSchema), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(
        await service.recordActivity(
          (await authenticate(request)).userId,
          request.params.materialId,
          request.body,
          request.query.planId,
        ),
      );
    },
  );

  api.get(
    '/improvement-plan/practice-tests',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Recommended practice tests',
        query: planQuerySchema,
        response: { 200: dataResponseSchema(practiceRecommendationSchema.array()), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(
        await service.practiceTests((await authenticate(request)).userId, request.query.planId),
      );
    },
  );

  api.get(
    '/improvement-plan/progress',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Progress of the plan (computed on the server)',
        query: planQuerySchema,
        response: { 200: dataResponseSchema(progressSchema), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.progress((await authenticate(request)).userId, request.query.planId));
    },
  );

  api.get(
    '/improvement-plan/progress/history',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Practice results over time',
        query: progressHistoryQuerySchema,
        response: { 200: dataResponseSchema(progressHistoryItemSchema.array()), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.progressHistory((await authenticate(request)).userId, request.query));
    },
  );

  api.post(
    '/improvement-plan/refresh',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Re-rank the plan after new practice results (a no-op when nothing is new)',
        query: planQuerySchema,
        response: { 200: dataResponseSchema(refreshResultSchema), ...errors },
      },
    },
    async (request, response) => {
      personal(response);
      return ok(await service.refresh((await authenticate(request)).userId, request.query.planId));
    },
  );

  api.post(
    '/practice-tests/:practiceTestId/start',
    {
      preHandler: guard,
      schema: {
        tags,
        security,
        summary: 'Start (or resume) a recommended practice test on the practice engine',
        params: practiceTestParamsSchema,
        response: {
          200: dataResponseSchema(startPracticeResultSchema),
          201: dataResponseSchema(startPracticeResultSchema),
          ...errors,
        },
      },
    },
    async (request, response) => {
      personal(response);
      const { created, ...result } = await service.startPracticeTest(
        await authenticate(request),
        request.params.practiceTestId,
      );
      response.status(created ? 201 : 200);
      return ok({
        attemptId: result.attemptId,
        practiceTestId: result.practiceTestId,
        questionCount: result.questionCount,
        durationMinutes: result.durationMinutes,
        resumed: result.resumed,
        startedAt: result.startedAt,
      });
    },
  );
}

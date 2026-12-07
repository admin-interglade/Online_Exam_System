import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, optionalAuth, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import {
  answerBodySchema,
  answerResultSchema,
  attemptParamsSchema,
  attemptSchema,
  beginResultSchema,
  createAttemptBodySchema,
  createdAttemptSchema,
  practiceInfoSchema,
  practiceQuerySchema,
  resultSchema,
  reviewSchema,
  submitResultSchema,
} from './practice-tests.schemas.js';
import { PracticeTestsService } from './practice-tests.service.js';

const PracticePermissions = { TAKE: 'attempts:take', READ: 'attempts:read' } as const;

function service(deps: AppDependencies) {
  return new PracticeTestsService({
    db: deps.db,
    audit: deps.audit,
    settings: deps.tenantSettings,
    timeZone: deps.config.publicSite.timeZone,
    publicOrganizationId: deps.config.publicSite.organizationId ?? null,
  });
}

/** `GET /api/v1/practice`: the practice configuration (public) and a student's allowance. */
export function practiceInfoController(api: ApiRouter, deps: AppDependencies): void {
  const practice = service(deps);
  api.get(
    '/',
    {
      // PUBLIC: visitors read the configuration. A signed-in student also gets their own daily
      // allowance; the session (never a parameter) decides whose.
      preHandler: optionalAuth,
      schema: {
        tags: ['practice-tests'],
        summary: 'Practice test configuration and the signed-in student’s daily allowance',
        query: practiceQuerySchema,
        response: { 200: dataResponseSchema(practiceInfoSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await practice.info(request.principal ?? null, request.query));
    },
  );
}

/** Practice attempts: `/api/v1/attempts` (students; an attempt is only ever its owner's). */
export function practiceAttemptsController(api: ApiRouter, deps: AppDependencies): void {
  const practice = service(deps);
  const tags = ['practice-tests'];
  const security = [{ sessionCookie: [] }];
  const student = (permission: string) =>
    requireAccess({ anyRole: [ROLES.STUDENT], allPermissions: [permission] });
  const take = student(PracticePermissions.TAKE);
  const read = student(PracticePermissions.READ);
  const startLimit = createRateLimiter({ windowMs: 60_000, max: 30 });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };

  api.post(
    '/',
    {
      preHandler: [startLimit, take],
      schema: {
        tags,
        security,
        summary: 'Start a practice test (201), or get the unfinished one again (200, resumed)',
        body: createAttemptBodySchema,
        response: {
          200: dataResponseSchema(createdAttemptSchema),
          201: dataResponseSchema(createdAttemptSchema),
          422: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const { attempt, created } = await practice.createAttempt(
        await authenticate(request),
        request.body,
      );
      response.status(created ? 201 : 200).setHeader('Cache-Control', 'private, no-store');
      return ok(attempt);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'An attempt: status, current question, saved answers and remaining time (resume)',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(attemptSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await practice.get(await authenticate(request), request.params.id));
    },
  );

  api.post(
    '/:id/begin',
    {
      preHandler: take,
      schema: {
        tags,
        security,
        summary: 'Begin the test after the instructions: starts the server timer',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(beginResultSchema), ...conflicts },
      },
    },
    async (request) => ok(await practice.begin(await authenticate(request), request.params.id)),
  );

  api.post(
    '/:id/answers',
    {
      preHandler: take,
      schema: {
        tags,
        security,
        summary: 'Answer or skip the current question',
        params: attemptParamsSchema,
        body: answerBodySchema,
        response: { 200: dataResponseSchema(answerResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await practice.answer(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/submit',
    {
      preHandler: take,
      schema: {
        tags,
        security,
        summary: 'Submit the test and calculate the result (idempotent)',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(submitResultSchema), ...conflicts },
      },
    },
    async (request) => ok(await practice.submit(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/result',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'The scorecard of a completed attempt',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(resultSchema), ...conflicts },
      },
    },
    async (request) => ok(await practice.result(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/review',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Answers, correct answers and explanations of a completed attempt',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(reviewSchema), ...conflicts },
      },
    },
    async (request) => ok(await practice.review(await authenticate(request), request.params.id)),
  );
}

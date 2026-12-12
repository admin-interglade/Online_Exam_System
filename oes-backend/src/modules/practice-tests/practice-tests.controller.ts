import type { Request } from 'express';

import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { buildPageMeta } from '../../common/http/pagination.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { meetsRequirement } from '../../common/security/principal.js';
import { authenticate, optionalAuth, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import type { PracticeOwner } from './practice-tests.repository.js';
import { isVisitorTokenShape, sha256Hex, VISITOR_TOKEN_HEADER } from './practice-tests.rules.js';
import {
  analyticsSchema,
  answerBodySchema,
  answerResultSchema,
  attemptParamsSchema,
  attemptSchema,
  beginResultSchema,
  createAttemptBodySchema,
  createdAttemptSchema,
  practiceInfoSchema,
  practiceQuerySchema,
  resultHistoryResponseSchema,
  resultSchema,
  reviewSchema,
  studentAnalyticsQuerySchema,
  studentResultsQuerySchema,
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

/**
 * Who is calling a practice attempt route: the signed-in student (by session) or, without a
 * session, the visitor holding the attempt's secret. A signed-in non-student is refused; a
 * visitor without a well-formed secret is unauthenticated. A wrong secret simply finds no
 * attempt (404), the same as an unknown id.
 */
function ownerOf(request: Request, permission: string): PracticeOwner {
  const principal = request.principal;
  if (principal) {
    if (!meetsRequirement(principal, { anyRole: [ROLES.STUDENT], allPermissions: [permission] })) {
      throw AppError.forbidden(undefined, `missing-permission ${permission}`);
    }
    return { kind: 'student', userId: principal.userId };
  }
  const token = request.headers[VISITOR_TOKEN_HEADER];
  if (!isVisitorTokenShape(token)) throw AppError.unauthenticated();
  return { kind: 'visitor', tokenHash: sha256Hex(token) };
}

/**
 * Practice attempts: `/api/v1/attempts`. Students use their session; visitors use the secret
 * they received when the attempt was created (`X-Practice-Token`). An attempt is only ever its
 * owner's. Visitors can start, answer, submit and review, and nothing else.
 */
export function practiceAttemptsController(api: ApiRouter, deps: AppDependencies): void {
  const practice = service(deps);
  const tags = ['practice-tests'];
  // Either a session cookie (students) or the visitor secret header.
  const security: readonly Readonly<Record<string, readonly string[]>>[] = [
    { sessionCookie: [] },
    {},
  ];
  const startLimit = createRateLimiter({ windowMs: 60_000, max: 30 });
  // Visitors cost more to serve (no per-student identity), so they get a tighter burst limit.
  const visitorStartLimit = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    skip: (request) => Boolean(request.principal),
  });
  const conflicts = { 409: errorResponseSchema, ...standardErrorResponses };

  api.post(
    '/',
    {
      preHandler: [startLimit, optionalAuth, visitorStartLimit],
      schema: {
        tags,
        security,
        summary:
          'Start a practice test (201), or for a student get the unfinished one again (200, resumed). Visitors need no session and receive an accessToken',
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
      response.setHeader('Cache-Control', 'private, no-store');
      if (request.principal) {
        // Signed in: only a student may practise, with their own allowance and category.
        const principal = request.principal;
        if (
          !meetsRequirement(principal, {
            anyRole: [ROLES.STUDENT],
            allPermissions: [PracticePermissions.TAKE],
          })
        ) {
          throw AppError.forbidden(undefined, `missing-permission ${PracticePermissions.TAKE}`);
        }
        const { attempt, created } = await practice.createAttempt(principal, request.body);
        response.status(created ? 201 : 200);
        return ok(attempt);
      }
      const { attempt } = await practice.createVisitorAttempt(
        { clientKey: request.ip ?? 'unknown' },
        request.body,
      );
      response.status(201);
      return ok(attempt);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: optionalAuth,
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
      return ok(await practice.get(ownerOf(request, PracticePermissions.READ), request.params.id));
    },
  );

  api.post(
    '/:id/begin',
    {
      preHandler: optionalAuth,
      schema: {
        tags,
        security,
        summary: 'Begin the test after the instructions: starts the server timer',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(beginResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await practice.begin(ownerOf(request, PracticePermissions.TAKE), request.params.id)),
  );

  api.post(
    '/:id/answers',
    {
      preHandler: optionalAuth,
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
      ok(
        await practice.answer(
          ownerOf(request, PracticePermissions.TAKE),
          request.params.id,
          request.body,
        ),
      ),
  );

  api.post(
    '/:id/submit',
    {
      preHandler: optionalAuth,
      schema: {
        tags,
        security,
        summary: 'Submit the test and calculate the result (idempotent)',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(submitResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await practice.submit(ownerOf(request, PracticePermissions.TAKE), request.params.id)),
  );

  api.get(
    '/:id/result',
    {
      preHandler: optionalAuth,
      schema: {
        tags,
        security,
        summary: 'The scorecard of a completed attempt',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(resultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await practice.result(ownerOf(request, PracticePermissions.READ), request.params.id)),
  );

  api.get(
    '/:id/review',
    {
      preHandler: optionalAuth,
      schema: {
        tags,
        security,
        summary: 'Answers, correct answers and explanations of a completed attempt',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(reviewSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await practice.review(ownerOf(request, PracticePermissions.READ), request.params.id)),
  );
}

/**
 * `GET /api/v1/student/results`: a student's previous practice results with summary totals, and
 * `/analytics` for the score trend and topic strengths. Always the signed-in student's own.
 */
export function studentResultsController(api: ApiRouter, deps: AppDependencies): void {
  const practice = service(deps);
  const tags = ['practice-tests'];
  const security = [{ sessionCookie: [] }];
  const student = requireAccess({ anyRole: [ROLES.STUDENT], allPermissions: ['results:read'] });

  api.get(
    '/',
    {
      preHandler: student,
      schema: {
        tags,
        security,
        summary:
          'Completed practice tests of the signed-in student: filters, sorting, pages, summary',
        query: studentResultsQuerySchema,
        response: { 200: resultHistoryResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { items, total, summary } = await practice.results(
        await authenticate(request),
        request.query,
      );
      return {
        data: items,
        meta: { pagination: buildPageMeta(request.query, total), summary },
      };
    },
  );

  api.get(
    '/analytics',
    {
      preHandler: student,
      schema: {
        tags,
        security,
        summary: 'Score trend and topic strengths and weaknesses of the signed-in student',
        query: studentAnalyticsQuerySchema,
        response: { 200: dataResponseSchema(analyticsSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await practice.analytics(await authenticate(request), request.query));
    },
  );
}

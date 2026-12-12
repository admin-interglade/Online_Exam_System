import type { AppDependencies } from '../../app.js';
import { cacheTtlPolicy } from '../../common/cache/index.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { deviceFingerprintOf } from '../exams/index.js';

import {
  consentBodySchema,
  consentResultSchema,
  eligibilitySchema,
  examParamsSchema,
  instructionsSchema,
  levelInvitationSchema,
  reattemptEligibilitySchema,
  startBodySchema,
  startResultSchema,
  systemCheckBodySchema,
  systemCheckResultResponseSchema,
} from './exam-attempts.schemas.js';
import { ExamAttemptsService } from './exam-attempts.service.js';

/**
 * Exam start eligibility for students: `/api/v1/student/exams` (docs/exam-eligibility-api.md).
 * HTTP only: the signed-in student is always the one acting, and every rule lives in the service.
 */
export function examAttemptsController(api: ApiRouter, deps: AppDependencies): void {
  const service = new ExamAttemptsService({
    db: deps.db,
    audit: deps.audit,
    settings: deps.tenantSettings,
    timeZone: deps.config.publicSite.timeZone,
    cache: deps.cache,
    cacheTtl: cacheTtlPolicy(deps.config),
  });
  const tags = ['exam-attempts'];
  const security = [{ sessionCookie: [] }];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });
  const canTake = requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] });

  // Registered before the `/:examId/...` routes (a fixed path never reads as an exam id).
  api.get(
    '/level-2',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'The Level 2 invitation: eligibility, the exam and its schedule, or why not',
        description:
          'Always 200. Only the signed-in student’s own eligibility is read. Starting still re-checks everything (`POST /:examId/start`).',
        response: { 200: dataResponseSchema(levelInvitationSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.levelInvitation(await authenticate(request), 2));
    },
  );

  api.get(
    '/level-1/reattempt-eligibility',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary:
          'Whether the student may re-attempt their latest Level 1 exam: attempts left and the fee',
        description:
          'Always 200 with `eligible` and, when not, `reason`. Only the signed-in student’s own attempts are read. Starting still re-checks everything (`POST /:examId/start`).',
        response: {
          200: dataResponseSchema(reattemptEligibilitySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.reattemptEligibility(await authenticate(request)));
    },
  );

  api.get(
    '/:examId/eligibility',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary:
          'The six (plus registration) eligibility checks of an exam for the signed-in student',
        description:
          'Always 200 with `eligible` and every check, so the screen can show the exact reason. For display only: `POST /start` repeats every check.',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(eligibilitySchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.eligibility(await authenticate(request), request.params.examId));
    },
  );

  api.get(
    '/:examId/instructions',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary:
          'What the student reads before starting: marking, navigation, rules, technical requirements, the declaration and the eligibility result',
        description:
          'Always 200 for a visible exam (the eligibility result is embedded, never a 403). No questions, answers or explanations. 404 for an unknown, other-organization or draft exam.',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(instructionsSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.instructions(await authenticate(request), request.params.examId));
    },
  );

  api.post(
    '/:examId/system-check',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Record the browser’s system check (advisory; never affects eligibility)',
        description:
          'Idempotent per `checkSessionId` (201 the first time, 200 afterwards). At most 30 runs per exam per hour (429).',
        params: examParamsSchema,
        body: systemCheckBodySchema,
        response: {
          200: dataResponseSchema(systemCheckResultResponseSchema),
          201: dataResponseSchema(systemCheckResultResponseSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { result, created } = await service.systemCheck(
        await authenticate(request),
        request.params.examId,
        request.body,
        { ip: request.ip ?? null, userAgent: request.headers['user-agent'] ?? null },
      );
      response.status(created ? 201 : 200);
      return ok(result);
    },
  );

  api.post(
    '/:examId/consent',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Record the exam consent (idempotent; the time is the server’s)',
        params: examParamsSchema,
        body: consentBodySchema,
        response: {
          200: dataResponseSchema(consentResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.consent(await authenticate(request), request.params.examId, request.body, {
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
        }),
      );
    },
  );

  api.post(
    '/:examId/start',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary:
          'Start the exam: re-check eligibility, then create (201) or resume (200) the attempt',
        description:
          '403 `EXAM_NOT_ELIGIBLE` lists every failed check in `details` (`field` = check name, `issue` = message) and creates nothing.',
        params: examParamsSchema,
        body: startBodySchema,
        response: {
          200: dataResponseSchema(startResultSchema),
          201: dataResponseSchema(startResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { attempt, created } = await service.start(
        await authenticate(request),
        request.params.examId,
        {
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
          fingerprint: deviceFingerprintOf(request.headers),
        },
        request.body,
      );
      response.status(created ? 201 : 200);
      return ok(attempt);
    },
  );
}

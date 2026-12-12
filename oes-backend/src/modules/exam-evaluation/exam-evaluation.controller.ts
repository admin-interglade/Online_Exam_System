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
import { LevelEligibilityService } from '../level-eligibility/index.js';

import {
  attemptParamsSchema,
  evaluationStatusSchema,
  examParamsSchema,
  publishBodySchema,
  publishResultSchema,
  rankingQueuedSchema,
  reEvaluateBodySchema,
  reEvaluateResultSchema,
  retryResultSchema,
  studentResultSchema,
} from './exam-evaluation.schemas.js';
import { ExamEvaluationService } from './exam-evaluation.service.js';

export function examEvaluationService(deps: AppDependencies): ExamEvaluationService {
  const logger = deps.logger.child({ component: 'exam-evaluation' });
  return new ExamEvaluationService({
    db: deps.db,
    audit: deps.audit,
    logger,
    levels: new LevelEligibilityService({
      db: deps.db,
      audit: deps.audit,
      timeZone: deps.config.publicSite.timeZone,
      logger,
    }),
  });
}

const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };

/**
 * Evaluation and publication for administrators: `/api/v1/admin/exams/:examId`
 * (docs/exam-evaluation-api.md). Organization and Portal Admin only, always scoped to their
 * organization (another organization's exam is a 404). Every route also checks the role, because
 * students hold `results:read`.
 */
export function examEvaluationAdminController(api: ApiRouter, deps: AppDependencies): void {
  const service = examEvaluationService(deps);
  const tags = ['exam-evaluation'];
  const canRead = requireAccess({ allPermissions: ['results:read'], anyRole: CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['results:read', 'results:publish'],
    anyRole: CENTRAL,
  });

  api.get(
    '/:examId/evaluation',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Evaluation, ranking and publication status of an exam',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(evaluationStatusSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.status(await authenticate(request), request.params.examId));
    },
  );

  api.post(
    '/:examId/evaluation/retry-failed',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Queue the failed (dead-lettered) evaluation jobs of the exam again',
        params: examParamsSchema,
        response: { 200: dataResponseSchema(retryResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.retryFailed(await authenticate(request), request.params.examId)),
  );

  api.post(
    '/:examId/evaluation/rankings',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Queue a ranking run (overall, category, school rank and percentile)',
        description:
          '409 EVALUATION_IN_PROGRESS while evaluation jobs of the exam are unfinished: ranks need the whole population.',
        params: examParamsSchema,
        response: { 202: dataResponseSchema(rankingQueuedSchema), ...errors },
      },
    },
    async (request, response) => {
      response.status(202);
      return ok(await service.queueRanking(await authenticate(request), request.params.examId));
    },
  );

  api.post(
    '/:examId/results/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish the exam results to students',
        description:
          '409 RESULTS_NOT_READY (with the blockers as details) unless every evaluation finished and the ranking is current.',
        params: examParamsSchema,
        body: publishBodySchema,
        response: { 200: dataResponseSchema(publishResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await service.publish(await authenticate(request), request.params.examId)),
  );

  api.post(
    '/:examId/re-evaluate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Re-evaluate the exam after an answer key correction (new evaluation versions)',
        description:
          "`answerKeyVersion` must be the exam's current version + 1 (409 ANSWER_KEY_VERSION_CONFLICT). Previous evaluations are kept and audited.",
        params: examParamsSchema,
        body: reEvaluateBodySchema,
        response: { 202: dataResponseSchema(reEvaluateResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.status(202);
      return ok(
        await service.reEvaluate(await authenticate(request), request.params.examId, request.body),
      );
    },
  );
}

/** A student's evaluated result: `/api/v1/student/exam-attempts/:attemptId/result`. */
export function examEvaluationStudentController(api: ApiRouter, deps: AppDependencies): void {
  const service = examEvaluationService(deps);
  api.get(
    '/:attemptId/result',
    {
      preHandler: requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] }),
      schema: {
        tags: ['exam-evaluation'],
        security,
        summary:
          "The evaluation status and, once published, the result of the student's own attempt",
        description:
          'PENDING / PROCESSING / FAILED until the result is published; never marks or answers before that.',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(studentResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.result(await authenticate(request), request.params.attemptId));
    },
  );
}

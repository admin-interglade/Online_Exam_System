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

import {
  evidenceBodySchema,
  examParamsSchema,
  identityVerificationSchema,
} from './exam-identity.schemas.js';
import { ExamIdentityService } from './exam-identity.service.js';

/**
 * Pre-exam identity verification for students:
 * `/api/v1/student/exams/:examId/identity-verification` (docs/exam-identity-verification-api.md).
 * HTTP only. The signed-in student is always the subject; images are never sent back.
 */
export function examIdentityController(api: ApiRouter, deps: AppDependencies): void {
  const service = new ExamIdentityService({
    db: deps.db,
    storage: deps.integrations.storage,
    faceMatch: deps.integrations.faceMatch,
    audit: deps.audit,
    settings: deps.tenantSettings,
  });
  const tags = ['exam-identity'];
  const security = [{ sessionCookie: [] }];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });
  const canTake = requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] });
  const responses = {
    200: dataResponseSchema(identityVerificationSchema),
    409: errorResponseSchema,
    ...standardErrorResponses,
  };

  api.get(
    '/:examId/identity-verification',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'What identity verification the exam requires and its authoritative state',
        description:
          '`gate` is the same decision `POST /:examId/start` makes. 404 for an unknown, other-organization or draft exam.',
        params: examParamsSchema,
        response: responses,
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.status(await authenticate(request), request.params.examId));
    },
  );

  api.post(
    '/:examId/identity-verification/selfie',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Submit a reference selfie; the server compares it with the registered photo',
        description:
          'Idempotent per `submissionId`. 409 while another selfie is being checked, once verified, or after the exam started; 429 when every attempt is used.',
        params: examParamsSchema,
        body: evidenceBodySchema,
        response: responses,
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.submitSelfie(
          await authenticate(request),
          request.params.examId,
          request.body,
        ),
      );
    },
  );

  api.post(
    '/:examId/identity-verification/id-card',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Submit an ID card image as evidence (stored, not authenticated)',
        description:
          'Only when the exam asks for an ID card (409 otherwise). Idempotent per `submissionId`.',
        params: examParamsSchema,
        body: evidenceBodySchema,
        response: responses,
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.submitIdCard(
          await authenticate(request),
          request.params.examId,
          request.body,
        ),
      );
    },
  );
}

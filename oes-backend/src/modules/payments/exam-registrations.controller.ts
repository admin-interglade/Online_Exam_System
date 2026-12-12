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
import { createRateLimiter } from '../../middleware/security.js';

import {
  createExamRegistrationBodySchema,
  examRegistrationParamsSchema,
  examRegistrationSchema,
} from './exam-registrations.schemas.js';
import { ExamRegistrationsService } from './exam-registrations.service.js';

/** `/api/v1/student/exams/:examId/registrations`: a student enrols in a competition. */
export function examRegistrationsController(api: ApiRouter, deps: AppDependencies): void {
  const registrations = new ExamRegistrationsService({ db: deps.db, audit: deps.audit });
  const limit = createRateLimiter({ windowMs: 600_000, max: 30 });
  // Students read their own record (`students:read`, scope self); the student is the session.
  const guard = requireAccess({ anyRole: [ROLES.STUDENT], allPermissions: ['students:read'] });

  api.post(
    '/:examId/registrations',
    {
      preHandler: [limit, guard],
      schema: {
        tags: ['competition-registration'],
        security: [{ sessionCookie: [] }],
        summary: 'Enrol the signed-in student in a competition (exam) open for registration',
        description:
          '201 PENDING_PAYMENT, or CONFIRMED when the registration fee is already paid. 404 when the exam is missing or not open for registration; 403 when it is not for the student’s category; 409 ALREADY_REGISTERED.',
        params: examRegistrationParamsSchema,
        body: createExamRegistrationBodySchema,
        response: {
          201: dataResponseSchema(examRegistrationSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const created = await registrations.register(
        await authenticate(request),
        request.params.examId,
        request.body,
      );
      response.status(201).setHeader('Cache-Control', 'private, no-store');
      return ok(created);
    },
  );
}

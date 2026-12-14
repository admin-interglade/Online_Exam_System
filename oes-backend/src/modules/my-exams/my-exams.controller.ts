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
import { examAttemptsService } from '../exam-attempts/index.js';

import { calendarParamsSchema, myExamsQuerySchema, myExamsSchema } from './my-exams.schemas.js';
import { MyExamsService } from './my-exams.service.js';

/**
 * The student's "My Exams" page (docs/my-exams-api.md), next to the exam start routes under
 * `/api/v1/student/exams`: `GET /my-exams` and `GET /:examId/calendar`. HTTP only: the session
 * is always the student, and every rule lives in the service.
 */
export function myExamsController(api: ApiRouter, deps: AppDependencies): void {
  const attempts = examAttemptsService(deps);
  const service = new MyExamsService({
    db: deps.db,
    audit: deps.audit,
    settings: deps.tenantSettings,
    timeZone: deps.config.publicSite.timeZone,
    eligibility: (principal, examId) => attempts.eligibility(principal, examId),
  });
  const tags = ['my-exams'];
  const security = [{ sessionCookie: [] }];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });

  // A fixed path. No `GET /:examId` route exists under this prefix, so it can never be shadowed.
  api.get(
    '/my-exams',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s upcoming and past exams (paginated per tab)',
        description:
          'Without `tab`, the first page of both lists. Upcoming states and `canStart` come from the same checks `POST /:examId/start` runs; it re-checks everything. Scores and qualification are present only for PUBLISHED results.',
        query: myExamsQuerySchema,
        response: { 200: dataResponseSchema(myExamsSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.list(await authenticate(request), request.query));
    },
  );

  api.get(
    '/:examId/calendar',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'An iCalendar (.ics) event of an upcoming exam (text/calendar)',
        description:
          '404 for an exam that is not the student’s; 409 EXAM_NOT_UPCOMING once the window has closed. The event id is stable per exam and student, so a re-download updates the same event.',
        params: calendarParamsSchema,
        response: { 409: errorResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const file = await service.calendar(await authenticate(request), request.params.examId);
      response
        .status(200)
        .type('text/calendar; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .set('Cache-Control', 'private, no-store')
        .set('X-Content-Type-Options', 'nosniff')
        .send(file.body);
      return undefined;
    },
  );
}

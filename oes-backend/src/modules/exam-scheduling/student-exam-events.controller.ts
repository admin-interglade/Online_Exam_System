import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import {
  eventParamsSchema,
  selectionResultSchema,
  selectSlotBodySchema,
  studentEventDetailSchema,
  studentEventSchema,
  studentEventsQuerySchema,
} from './exam-scheduling.schemas.js';
import { StudentExamEventsService } from './student-exam-events.service.js';

/**
 * The student's exam events and slot self-selection: `/api/v1/student/exam-events`
 * (docs/exam-scheduling-api.md). The signed-in student is always the one acting.
 */
export function studentExamEventsController(api: ApiRouter, deps: AppDependencies): void {
  const service = new StudentExamEventsService({
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  });
  const tags = ['exam-scheduling'];
  const security = [{ sessionCookie: [] }];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });
  const canSelect = requireAccess({
    allPermissions: ['exams:read', 'exam-slots:select'],
    anyRole: [ROLES.STUDENT],
  });

  api.get(
    '/',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'Exam events the student may see, with their eligibility and own registration',
        query: studentEventsQuerySchema,
        response: { 200: paginatedResponseSchema(studentEventSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const result = await service.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'One exam event with its slots and their availability (never reserves a slot)',
        params: eventParamsSchema,
        response: { 200: dataResponseSchema(studentEventDetailSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.get(await authenticate(request), request.params.id));
    },
  );

  api.post(
    '/:id/registration',
    {
      preHandler: canSelect,
      schema: {
        tags,
        security,
        summary: 'Choose a slot before the registration deadline',
        params: eventParamsSchema,
        body: selectSlotBodySchema,
        response: {
          201: dataResponseSchema(selectionResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const selected = await service.select(
        await authenticate(request),
        request.params.id,
        request.body,
      );
      response.status(201);
      return ok(selected);
    },
  );
}

import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { SCHOOL_STUDENTS_MANAGE, SCHOOL_STUDENTS_READ } from './school-students.permissions.js';
import {
  categoryPreviewQuerySchema,
  categoryPreviewSchema,
  listSchoolStudentsQuerySchema,
  noQuerySchema,
  registerSchoolStudentBodySchema,
  registrationOptionsSchema,
  registrationResultSchema,
  schoolStudentDetailSchema,
  schoolStudentPageSchema,
  schoolStudentParamsSchema,
  statusChangeBodySchema,
  statusChangeResultSchema,
  updateResultSchema,
  updateSchoolStudentBodySchema,
} from './school-students.schemas.js';
import { SchoolStudentsService } from './school-students.service.js';

/**
 * School student registration and management: `/api/v1/school-admin/students/*` (ADR 0013).
 * School Admins only; the school is always the session's. No route accepts a school id (the
 * strict schemas answer 400), and another school's student is 404.
 */
export function schoolStudentsController(api: ApiRouter, deps: AppDependencies): void {
  const students = new SchoolStudentsService(deps);
  const canRead = requireAccess(SCHOOL_STUDENTS_READ);
  const canManage = requireAccess(SCHOOL_STUDENTS_MANAGE);
  const tags = ['school-students'];
  const security = [{ sessionCookie: [] }];
  const conflictResponses = { ...standardErrorResponses, 409: errorResponseSchema };

  api.get(
    '/options',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The School Admin’s school (read-only) and the registration form choices',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(registrationOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.options(await authenticate(request))),
  );

  api.get(
    '/category-preview',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The category the system would assign for a date of birth and grade',
        description:
          'Display only. Registration assigns the category again on the server; it is never taken from the client.',
        query: categoryPreviewQuerySchema,
        response: { 200: dataResponseSchema(categoryPreviewSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await students.categoryPreview(await authenticate(request), request.query)),
  );

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Search, filter and page the students of the School Admin’s school',
        query: listSchoolStudentsQuerySchema,
        response: { 200: dataResponseSchema(schoolStudentPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.list(await authenticate(request), request.query)),
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Register one student for the School Admin’s school (201; 200 when replayed)',
        description:
          'Same fields and rules as self-registration, without school or password: the school is the session’s and the student sets a password from the activation link sent by email and SMS.',
        body: registerSchoolStudentBodySchema,
        response: {
          200: dataResponseSchema(registrationResultSchema),
          201: dataResponseSchema(registrationResultSchema),
          ...conflictResponses,
        },
      },
    },
    async (request, response) => {
      const result = await students.register(await authenticate(request), request.body);
      response.status(result.replayed ? 200 : 201);
      return ok(result);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One student of the school, with activation and guardian-consent status',
        params: schoolStudentParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(schoolStudentDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.get(await authenticate(request), request.params.id)),
  );

  api.patch(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Correct permitted details (category recalculated when DOB or grade change)',
        params: schoolStudentParamsSchema,
        query: noQuerySchema,
        body: updateSchoolStudentBodySchema,
        response: { 200: dataResponseSchema(updateResultSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(await students.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/deactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Deactivate the account (history, payments and results are kept)',
        params: schoolStudentParamsSchema,
        query: noQuerySchema,
        body: statusChangeBodySchema,
        response: { 200: dataResponseSchema(statusChangeResultSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(
        await students.deactivate(
          await authenticate(request),
          request.params.id,
          request.body.reason,
        ),
      ),
  );

  api.post(
    '/:id/reactivate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Reactivate a deactivated account (restores its previous status)',
        params: schoolStudentParamsSchema,
        query: noQuerySchema,
        body: statusChangeBodySchema,
        response: { 200: dataResponseSchema(statusChangeResultSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(
        await students.reactivate(
          await authenticate(request),
          request.params.id,
          request.body.reason,
        ),
      ),
  );

  api.post(
    '/:id/activation/resend',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Send a new activation link by email and SMS (the previous link stops working)',
        params: schoolStudentParamsSchema,
        query: noQuerySchema,
        response: {
          200: dataResponseSchema(schoolStudentDetailSchema),
          ...conflictResponses,
        },
      },
    },
    async (request) =>
      ok(await students.resendActivation(await authenticate(request), request.params.id)),
  );
}

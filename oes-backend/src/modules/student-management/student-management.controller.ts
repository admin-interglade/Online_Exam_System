import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { requireScope } from '../auth/index.js';

import { ChangeRequestsService } from './change-requests.service.js';
import {
  changeRequestPageSchema,
  changeRequestParamsSchema,
  changeRequestSchema,
  decisionBodySchema,
  decisionResultSchema,
  listChangeRequestsQuerySchema,
  listStudentsQuerySchema,
  mergeBodySchema,
  mergePreviewQuerySchema,
  mergePreviewSchema,
  mergeResultSchema,
  sectionSchema,
  statusBodySchema,
  statusResultSchema,
  studentAttemptSchema,
  studentDetailSchema,
  studentHistorySchema,
  studentOptionsSchema,
  studentPageSchema,
  studentParamsSchema,
  studentPaymentSchema,
  studentProctoringSchema,
  studentResultSchema,
  updateStudentBodySchema,
  updateStudentResultSchema,
} from './student-management.schemas.js';
import { StudentManagementService } from './student-management.service.js';
import { StudentMergeService } from './student-merge.service.js';

/**
 * HTTP layer for central student management (ADR 0010): `/api/v1/admin/students`. Reads need
 * `students:read`, changes `students:manage`, and the payments, results and proctoring sections
 * also their own read permission. Only organization-level admins get through (School Admins are
 * school-scoped and refused); another organization's student is 404.
 */
export function studentManagementController(api: ApiRouter, deps: AppDependencies): void {
  const serviceDeps = { db: deps.db, audit: deps.audit, config: deps.config };
  const students = new StudentManagementService(serviceDeps);
  const merges = new StudentMergeService(serviceDeps);
  const requests = new ChangeRequestsService(serviceDeps);

  const tags = ['students'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: ['students:read'] });
  const canManage = requireAccess({ allPermissions: ['students:manage'] });
  const read = (permission: string) =>
    requireAccess({ allPermissions: ['students:read', permission] });
  const conflictResponses = { ...standardErrorResponses, 409: errorResponseSchema };
  const schoolInBody = requireScope({ schoolId: { in: 'body', name: 'schoolId' } });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Search students across every school of the organization',
        query: listStudentsQuerySchema,
        response: { 200: dataResponseSchema(studentPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.list(await authenticate(request), request.query)),
  );

  // --- collection-level routes (registered before `/:id`) -------------------------------------

  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Categories, grades and statuses for the filters and the edit form',
        response: { 200: dataResponseSchema(studentOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.options(await authenticate(request))),
  );

  api.get(
    '/merge-preview',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Both accounts, what would move, and any conflict that blocks the merge',
        query: mergePreviewQuerySchema,
        response: { 200: dataResponseSchema(mergePreviewSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(
        await merges.preview(
          await authenticate(request),
          request.query.sourceId,
          request.query.targetId,
        ),
      ),
  );

  api.post(
    '/merge',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Merge a duplicate account (source) into another (target), in one transaction',
        body: mergeBodySchema,
        response: { 200: dataResponseSchema(mergeResultSchema), ...conflictResponses },
      },
    },
    async (request) => ok(await merges.merge(await authenticate(request), request.body)),
  );

  api.get(
    '/change-requests',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Profile change requests (default: pending, oldest first)',
        query: listChangeRequestsQuerySchema,
        response: { 200: dataResponseSchema(changeRequestPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await requests.list(await authenticate(request), request.query)),
  );

  api.get(
    '/change-requests/:requestId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One profile change request with current and requested values',
        params: changeRequestParamsSchema,
        response: { 200: dataResponseSchema(changeRequestSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await requests.get(await authenticate(request), request.params.requestId)),
  );

  api.post(
    '/change-requests/:requestId/decision',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Approve (applies the change) or reject a pending request, with a reason',
        params: changeRequestParamsSchema,
        body: decisionBodySchema,
        response: { 200: dataResponseSchema(decisionResultSchema), ...conflictResponses },
      },
    },
    async (request) =>
      ok(
        await requests.decide(await authenticate(request), request.params.requestId, request.body),
      ),
  );

  // --- one student ----------------------------------------------------------------------------

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Student profile, status, category and allowed actions',
        params: studentParamsSchema,
        response: { 200: dataResponseSchema(studentDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.get(await authenticate(request), request.params.id)),
  );

  api.patch(
    '/:id',
    {
      preHandler: [canManage, schoolInBody],
      schema: {
        tags,
        security,
        summary:
          'Correct date of birth, grade or school (with a reason); recalculates the category',
        params: studentParamsSchema,
        body: updateStudentBodySchema,
        response: { 200: dataResponseSchema(updateStudentResultSchema), ...conflictResponses },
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
        summary: 'Deactivate the account (reason required); its sessions end at once',
        params: studentParamsSchema,
        body: statusBodySchema,
        response: { 200: dataResponseSchema(statusResultSchema), ...conflictResponses },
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
        summary: 'Reactivate the account (restores its previous status)',
        params: studentParamsSchema,
        body: statusBodySchema,
        response: { 200: dataResponseSchema(statusResultSchema), ...conflictResponses },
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

  api.get(
    '/:id/payments',
    {
      preHandler: read('payments:read'),
      schema: {
        tags,
        security,
        summary: 'Payments of the student (newest first, up to 100)',
        params: studentParamsSchema,
        response: {
          200: dataResponseSchema(sectionSchema(studentPaymentSchema)),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await students.payments(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/attempts',
    {
      preHandler: read('attempts:read'),
      schema: {
        tags,
        security,
        summary: 'Exam attempts of the student (newest first, up to 100)',
        params: studentParamsSchema,
        response: {
          200: dataResponseSchema(sectionSchema(studentAttemptSchema)),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await students.attempts(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/results',
    {
      preHandler: read('results:read'),
      schema: {
        tags,
        security,
        summary: 'Results of the student, published or not (newest first, up to 100)',
        params: studentParamsSchema,
        response: {
          200: dataResponseSchema(sectionSchema(studentResultSchema)),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await students.results(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/proctoring',
    {
      preHandler: read('proctoring:read'),
      schema: {
        tags,
        security,
        summary: 'Flagged proctoring snapshots and proctoring events of the student',
        params: studentParamsSchema,
        response: {
          200: dataResponseSchema(studentProctoringSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await students.proctoring(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/history',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Profile changes (old and new values) and the administrative audit trail',
        params: studentParamsSchema,
        response: { 200: dataResponseSchema(studentHistorySchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await students.history(await authenticate(request), request.params.id)),
  );
}

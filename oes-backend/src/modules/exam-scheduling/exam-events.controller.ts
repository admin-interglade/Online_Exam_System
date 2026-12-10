import { z } from 'zod';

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

import { ExamEventsService } from './exam-events.service.js';
import {
  assignBodySchema,
  assignmentItemSchema,
  assignResultSchema,
  cancelBodySchema,
  cancelResultSchema,
  createEventBodySchema,
  createSlotBodySchema,
  eligibleStudentSchema,
  eligibleStudentsQuerySchema,
  eventDetailSchema,
  eventOptionsSchema,
  eventParamsSchema,
  eventSchema,
  historyItemSchema,
  listAssignmentsQuerySchema,
  listEventsQuerySchema,
  moveBodySchema,
  moveResultSchema,
  registrationParamsSchema,
  rescheduleBodySchema,
  rescheduleResultSchema,
  scheduleEventBodySchema,
  slotParamsSchema,
  slotSchema,
  updateEventBodySchema,
  updateSlotBodySchema,
} from './exam-scheduling.schemas.js';
import { ExamSlotsService } from './exam-slots.service.js';

const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
const ADMINS = [...CENTRAL, ROLES.SCHOOL_ADMIN];

/**
 * Exam events, slots and assignments for admins: `/api/v1/admin/exam-events`
 * (docs/exam-scheduling-api.md). HTTP only: schemas, guards and the request → service →
 * response mapping. Every route also checks the role, because students hold `exams:read`.
 */
export function examEventsController(api: ApiRouter, deps: AppDependencies): void {
  const shared = {
    db: deps.db,
    audit: deps.audit,
    timeZone: deps.config.publicSite.timeZone,
  };
  const events = new ExamEventsService(shared);
  const slots = new ExamSlotsService(shared);
  const tags = ['exam-scheduling'];
  const security = [{ sessionCookie: [] }];
  const canRead = requireAccess({ allPermissions: ['exams:read'], anyRole: ADMINS });
  const canManage = requireAccess({
    allPermissions: ['exams:read', 'exams:manage'],
    anyRole: CENTRAL,
  });
  const canAssign = requireAccess({
    allPermissions: ['exams:read', 'exam-slots:assign'],
    anyRole: ADMINS,
  });
  const conflicts = {
    409: errorResponseSchema,
    422: errorResponseSchema,
    ...standardErrorResponses,
  };
  const detail = dataResponseSchema(eventDetailSchema);

  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Categories, levels, allocation modes, phases, time zone and limits',
        response: { 200: dataResponseSchema(eventOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await events.options(await authenticate(request))),
  );

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Exam events: search, filters (category, level, phase, date range), sort, pages',
        query: listEventsQuerySchema,
        response: { 200: paginatedResponseSchema(eventSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await events.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a DRAFT exam event from a published actual template version',
        body: createEventBodySchema,
        response: { 201: detail, ...conflicts },
      },
    },
    async (request, response) => {
      const created = await events.create(await authenticate(request), request.body);
      response.status(201);
      return ok(created);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One exam event with its slots',
        params: eventParamsSchema,
        response: { 200: detail, ...standardErrorResponses },
      },
    },
    async (request) => ok(await events.get(await authenticate(request), request.params.id)),
  );

  api.put(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Edit a draft event; a scheduled event only its name',
        params: eventParamsSchema,
        body: updateEventBodySchema,
        response: { 200: detail, ...conflicts },
      },
    },
    async (request) =>
      ok(await events.update(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/schedule',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Schedule a draft event (registration then follows its dates)',
        params: eventParamsSchema,
        body: scheduleEventBodySchema,
        response: { 200: detail, ...conflicts },
      },
    },
    async (request) =>
      ok(
        await events.schedule(
          await authenticate(request),
          request.params.id,
          request.body.expectedUpdatedAt,
        ),
      ),
  );

  api.post(
    '/:id/reschedule',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Reschedule (or preview the impact of rescheduling) a scheduled event',
        params: eventParamsSchema,
        body: rescheduleBodySchema,
        response: { 200: dataResponseSchema(rescheduleResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await events.reschedule(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/cancel',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Cancel an event: blocks new registrations, keeps every record',
        params: eventParamsSchema,
        body: cancelBodySchema,
        response: { 200: dataResponseSchema(cancelResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(await events.cancel(await authenticate(request), request.params.id, request.body)),
  );

  api.post(
    '/:id/slots',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Add a slot inside the exam window',
        params: eventParamsSchema,
        body: createSlotBodySchema,
        response: { 201: dataResponseSchema(slotSchema), ...conflicts },
      },
    },
    async (request, response) => {
      const created = await slots.createSlot(
        await authenticate(request),
        request.params.id,
        request.body,
      );
      response.status(201);
      return ok(created);
    },
  );

  api.put(
    '/:id/slots/:slotId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Change a slot; the capacity cannot go below the students already assigned',
        params: slotParamsSchema,
        body: updateSlotBodySchema,
        response: { 200: dataResponseSchema(slotSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(
        await slots.updateSlot(
          await authenticate(request),
          request.params.id,
          request.params.slotId,
          request.body,
        ),
      ),
  );

  api.delete(
    '/:id/slots/:slotId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Delete a slot nobody was ever assigned to',
        params: slotParamsSchema,
        response: { 409: errorResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      await slots.deleteSlot(await authenticate(request), request.params.id, request.params.slotId);
      response.status(204);
      return undefined;
    },
  );

  api.get(
    '/:id/eligible-students',
    {
      preHandler: canAssign,
      schema: {
        tags,
        security,
        summary: 'Students of the event category in the caller’s scope, with their eligibility',
        params: eventParamsSchema,
        query: eligibleStudentsQuerySchema,
        response: {
          200: paginatedResponseSchema(eligibleStudentSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await slots.eligibleStudents(
        await authenticate(request),
        request.params.id,
        request.query,
      );
      return paginated(result.items, result.pagination);
    },
  );

  api.post(
    '/:id/slots/:slotId/assignments',
    {
      preHandler: canAssign,
      schema: {
        tags,
        security,
        summary: 'Assign students to a slot, all or nothing',
        params: slotParamsSchema,
        body: assignBodySchema,
        response: { 201: dataResponseSchema(assignResultSchema), ...conflicts },
      },
    },
    async (request, response) => {
      const assigned = await slots.assign(
        await authenticate(request),
        request.params.id,
        request.params.slotId,
        request.body,
      );
      response.status(201);
      return ok(assigned);
    },
  );

  api.post(
    '/:id/assignments/:registrationId/move',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Move a registered student to another slot of the event',
        params: registrationParamsSchema,
        body: moveBodySchema,
        response: { 200: dataResponseSchema(moveResultSchema), ...conflicts },
      },
    },
    async (request) =>
      ok(
        await slots.move(
          await authenticate(request),
          request.params.id,
          request.params.registrationId,
          request.body,
        ),
      ),
  );

  api.get(
    '/:id/assignments',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Registrations of the event (school admins: their own school)',
        params: eventParamsSchema,
        query: listAssignmentsQuerySchema,
        response: { 200: paginatedResponseSchema(assignmentItemSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await slots.assignments(
        await authenticate(request),
        request.params.id,
        request.query,
      );
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:id/history',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Schedule changes of the event, newest first',
        params: eventParamsSchema,
        response: {
          200: dataResponseSchema(z.array(historyItemSchema)),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await events.history(await authenticate(request), request.params.id)),
  );
}

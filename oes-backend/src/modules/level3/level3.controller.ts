import type { Response } from 'express';
import { z } from 'zod';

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
  admitCardParamsSchema,
  allocationItemSchema,
  allocationListSchema,
  allocationParamsSchema,
  allocationQuerySchema,
  autoAllocateBodySchema,
  autoAllocateResultSchema,
  bulkDownloadBodySchema,
  cancelAllocationBodySchema,
  cardListSchema,
  cardQuerySchema,
  confirmBodySchema,
  confirmResultSchema,
  createSlotBodySchema,
  createVenueBodySchema,
  deletedSchema,
  examBodySchema,
  examQuerySchema,
  generateBodySchema,
  generateCardsBodySchema,
  generateCardsResultSchema,
  generateResultSchema,
  historyItemSchema,
  manualAllocateBodySchema,
  publishCardsResultSchema,
  publishResultSchema,
  reallocateBodySchema,
  saveConfigBodySchema,
  shortlistConfigSchema,
  shortlistListSchema,
  shortlistQuerySchema,
  slotParamsSchema,
  slotSchema,
  studentAllocationSchema,
  tokenParamsSchema,
  updateSlotBodySchema,
  updateVenueBodySchema,
  venueParamsSchema,
  venueSchema,
  verifyResultSchema,
} from './level3.schemas.js';
import type { Level3Deps } from './level3.shared.js';
import { Level3AdmitCardService, type PdfFile } from './level3-admit-card.service.js';
import { Level3AllocationService } from './level3-allocation.service.js';
import { Level3ShortlistService } from './level3-shortlist.service.js';
import { Level3StudentService } from './level3-student.service.js';
import { Level3VenuesService } from './level3-venues.service.js';

const ADMINS = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN];
const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };

export function level3Deps(deps: AppDependencies): Level3Deps {
  return {
    db: deps.db,
    audit: deps.audit,
    storage: deps.integrations.storage,
    timeZone: deps.config.publicSite.timeZone,
    signingSecret: deps.config.admitCards.signingSecret,
    publicBaseUrl: deps.config.admitCards.publicBaseUrl,
    logger: deps.logger.child({ component: 'level3' }),
  };
}

function sendFile(
  response: Response,
  file: PdfFile | { fileName: string; contentType: string; body: Buffer },
) {
  response
    .status(200)
    .type(file.contentType)
    .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
    .set('Cache-Control', 'private, no-store')
    .set('X-Content-Type-Options', 'nosniff')
    .send(file.body);
}

/**
 * Level 3 for administrators: `/api/v1/admin/exams/level-3` (docs/level3-api.md). Reads are open
 * to a school administrator for their own school; every change needs a central administrator
 * with `exams:manage`.
 */
export function level3AdminController(api: ApiRouter, deps: AppDependencies): void {
  const shared = level3Deps(deps);
  const shortlist = new Level3ShortlistService(shared);
  const venues = new Level3VenuesService(shared);
  const allocations = new Level3AllocationService(shared);
  const cards = new Level3AdmitCardService(shared);
  const tags = ['level-3'];
  const canRead = requireAccess({ allPermissions: ['exams:read'], anyRole: ADMINS });
  const canManage = requireAccess({
    allPermissions: ['exams:read', 'exams:manage'],
    anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  });
  const noStore = (response: Response) => response.setHeader('Cache-Control', 'private, no-store');

  // --- shortlist ------------------------------------------------------------------------------
  api.get(
    '/shortlist/config',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The Level 3 shortlist configuration',
        query: examQuerySchema,
        response: { 200: dataResponseSchema(shortlistConfigSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await shortlist.getConfig(await authenticate(request), request.query.examId));
    },
  );

  api.put(
    '/shortlist/config',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Save the shortlist criteria and the attendance confirmation window',
        body: saveConfigBodySchema,
        response: { 200: dataResponseSchema(shortlistConfigSchema), ...errors },
      },
    },
    async (request) => ok(await shortlist.saveConfig(await authenticate(request), request.body)),
  );

  api.get(
    '/shortlist',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The Level 2 candidates and their Level 3 shortlist status',
        query: shortlistQuerySchema,
        response: { 200: dataResponseSchema(shortlistListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await shortlist.list(await authenticate(request), request.query));
    },
  );

  api.post(
    '/shortlist/generate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Generate the shortlist from the finalized Level 2 results (idempotent)',
        body: generateBodySchema,
        response: { 200: dataResponseSchema(generateResultSchema), ...errors },
      },
    },
    async (request) => ok(await shortlist.generate(await authenticate(request), request.body)),
  );

  api.post(
    '/shortlist/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish the shortlist: students and schools are notified once',
        body: examBodySchema,
        response: { 200: dataResponseSchema(publishResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await shortlist.publish(await authenticate(request), request.body.examId)),
  );

  // --- venues and slots -----------------------------------------------------------------------
  api.get(
    '/venues',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Venues of a Level 3 exam with allocated and available capacity',
        query: examQuerySchema,
        response: { 200: dataResponseSchema(z.array(venueSchema)), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await venues.listVenues(await authenticate(request), request.query.examId));
    },
  );

  api.post(
    '/venues',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a venue',
        body: createVenueBodySchema,
        response: { 201: dataResponseSchema(venueSchema), ...errors },
      },
    },
    async (request, response) => {
      const venue = await venues.createVenue(await authenticate(request), request.body);
      response.status(201);
      return ok(venue);
    },
  );

  api.put(
    '/venues/:venueId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Edit, activate or deactivate a venue',
        params: venueParamsSchema,
        body: updateVenueBodySchema,
        response: { 200: dataResponseSchema(venueSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await venues.updateVenue(await authenticate(request), request.params.venueId, request.body),
      ),
  );

  api.delete(
    '/venues/:venueId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Delete a venue that never had an allocation',
        params: venueParamsSchema,
        response: { 200: dataResponseSchema(deletedSchema), ...errors },
      },
    },
    async (request) =>
      ok(await venues.deleteVenue(await authenticate(request), request.params.venueId)),
  );

  api.get(
    '/venues/:venueId/slots',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Slots of a venue',
        params: venueParamsSchema,
        response: { 200: dataResponseSchema(z.array(slotSchema)), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await venues.listSlots(await authenticate(request), request.params.venueId));
    },
  );

  api.post(
    '/venues/:venueId/slots',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Create a slot',
        params: venueParamsSchema,
        body: createSlotBodySchema,
        response: { 201: dataResponseSchema(slotSchema), ...errors },
      },
    },
    async (request, response) => {
      const slot = await venues.createSlot(
        await authenticate(request),
        request.params.venueId,
        request.body,
      );
      response.status(201);
      return ok(slot);
    },
  );

  api.put(
    '/venues/:venueId/slots/:slotId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Edit, activate or deactivate a slot',
        params: slotParamsSchema,
        body: updateSlotBodySchema,
        response: { 200: dataResponseSchema(slotSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await venues.updateSlot(
          await authenticate(request),
          request.params.venueId,
          request.params.slotId,
          request.body,
        ),
      ),
  );

  api.delete(
    '/venues/:venueId/slots/:slotId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Delete a slot that never had an allocation',
        params: slotParamsSchema,
        response: { 200: dataResponseSchema(deletedSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await venues.deleteSlot(
          await authenticate(request),
          request.params.venueId,
          request.params.slotId,
        ),
      ),
  );

  // --- allocations ----------------------------------------------------------------------------
  api.get(
    '/allocations',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Allocations of a Level 3 exam',
        query: allocationQuerySchema,
        response: { 200: dataResponseSchema(allocationListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await allocations.list(await authenticate(request), request.query));
    },
  );

  api.post(
    '/allocations/auto',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Allocate shortlisted students automatically',
        body: autoAllocateBodySchema,
        response: { 200: dataResponseSchema(autoAllocateResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await allocations.autoAllocate(await authenticate(request), request.body)),
  );

  api.post(
    '/allocations',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Allocate one shortlisted student to a venue and slot',
        body: manualAllocateBodySchema,
        response: { 201: dataResponseSchema(allocationItemSchema), ...errors },
      },
    },
    async (request, response) => {
      const row = await allocations.allocate(await authenticate(request), request.body);
      response.status(201);
      return ok(row);
    },
  );

  api.get(
    '/allocations/:allocationId/history',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The allocation history of one student',
        params: allocationParamsSchema,
        response: { 200: dataResponseSchema(z.array(historyItemSchema)), ...errors },
      },
    },
    async (request) =>
      ok(await allocations.history(await authenticate(request), request.params.allocationId)),
  );

  api.put(
    '/allocations/:allocationId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Reallocate a student (the previous allocation is kept in the history)',
        params: allocationParamsSchema,
        body: reallocateBodySchema,
        response: { 200: dataResponseSchema(allocationItemSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await allocations.reallocate(
          await authenticate(request),
          request.params.allocationId,
          request.body,
        ),
      ),
  );

  api.delete(
    '/allocations/:allocationId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Cancel an allocation',
        params: allocationParamsSchema,
        body: cancelAllocationBodySchema,
        response: {
          200: dataResponseSchema(
            z.object({ id: z.uuid(), allocationStatus: z.literal('CANCELLED') }),
          ),
          ...errors,
        },
      },
    },
    async (request) =>
      ok(
        await allocations.cancel(
          await authenticate(request),
          request.params.allocationId,
          request.body.reason,
        ),
      ),
  );

  // --- admit cards ----------------------------------------------------------------------------
  api.post(
    '/admit-cards/generate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Generate admit cards for valid allocations (idempotent)',
        body: generateCardsBodySchema,
        response: { 200: dataResponseSchema(generateCardsResultSchema), ...errors },
      },
    },
    async (request) => ok(await cards.generate(await authenticate(request), request.body)),
  );

  api.post(
    '/admit-cards/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish the generated admit cards: students and schools are notified',
        body: examBodySchema,
        response: { 200: dataResponseSchema(publishCardsResultSchema), ...errors },
      },
    },
    async (request) => ok(await cards.publish(await authenticate(request), request.body.examId)),
  );

  api.post(
    '/admit-cards/bulk-download',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'A ZIP of the PDFs of up to 200 allocations (application/zip)',
        body: bulkDownloadBodySchema,
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(response, await cards.bulkDownload(await authenticate(request), request.body));
      return undefined;
    },
  );

  api.get(
    '/admit-cards',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Admit cards of a Level 3 exam',
        query: cardQuerySchema,
        response: { 200: dataResponseSchema(cardListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await cards.list(await authenticate(request), request.query));
    },
  );

  api.get(
    '/admit-cards/:admitCardId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One admit card as a PDF (application/pdf)',
        params: admitCardParamsSchema,
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(
        response,
        await cards.adminDownload(await authenticate(request), request.params.admitCardId),
      );
      return undefined;
    },
  );
}

/** The student's Level 3 page: `/api/v1/student/exams/level-3`. */
export function level3StudentController(api: ApiRouter, deps: AppDependencies): void {
  const shared = level3Deps(deps);
  const student = new Level3StudentService(shared);
  const cards = new Level3AdmitCardService(shared);
  const tags = ['level-3'];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });
  const canTake = requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] });

  api.get(
    '/allocation',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s Level 3 shortlist state, venue and slot',
        response: { 200: dataResponseSchema(studentAllocationSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await student.allocationView(await authenticate(request)));
    },
  );

  api.post(
    '/attendance-confirmation',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Confirm attendance for the allocated venue and slot (idempotent)',
        body: confirmBodySchema,
        response: { 200: dataResponseSchema(confirmResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await student.confirm(await authenticate(request), request.body.allocationId)),
  );

  api.get(
    '/admit-card',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'Download the signed-in student’s own admit card (application/pdf)',
        description: '409 ATTENDANCE_NOT_CONFIRMED until attendance is confirmed.',
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(response, await cards.studentDownload(await authenticate(request)));
      return undefined;
    },
  );
}

/** Public admit card verification: `/api/v1/exams/level-3/admit-cards/verify/:token`. */
export function level3PublicController(api: ApiRouter, deps: AppDependencies): void {
  const cards = new Level3AdmitCardService(level3Deps(deps));
  const limit = createRateLimiter({ windowMs: 60_000, max: 60 });

  api.get(
    '/admit-cards/verify/:token',
    {
      preHandler: limit,
      schema: {
        tags: ['level-3'],
        summary: 'Verify a scanned admit card (public, rate limited)',
        description:
          'Only the minimum a venue needs is returned. An invalid token is valid: false.',
        params: tokenParamsSchema,
        response: { 200: dataResponseSchema(verifyResultSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      return ok(await cards.verify(request.params.token, request.ip || null));
    },
  );
}

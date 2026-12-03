import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, optionalAuth, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import { ContactRequestPermissions } from './contact-requests.permissions.js';
import {
  contactReceiptResponseSchema,
  contactRequestParamsSchema,
  contactRequestSchema,
  contactStatusResultSchema,
  createContactRequestBodySchema,
  listContactRequestsQuerySchema,
  updateContactStatusBodySchema,
} from './contact-requests.schemas.js';
import { ContactRequestsService } from './contact-requests.service.js';

function service(deps: AppDependencies) {
  return new ContactRequestsService({
    db: deps.db,
    audit: deps.audit,
    integrations: deps.integrations,
    config: deps.config,
    logger: deps.logger,
    tenantSettings: deps.tenantSettings,
  });
}

/** Public submission: `POST /api/v1/contact-requests` (OES-32). */
export function contactRequestsPublicController(api: ApiRouter, deps: AppDependencies): void {
  const contacts = service(deps);
  const submitLimit = createRateLimiter(deps.config.contact.rateLimit);

  // PUBLIC: Visitors (no account) submit enquiries. Protected by a strict per-IP rate limit,
  // a server-side CAPTCHA check, strict body validation and length limits. A signed-in user's
  // id is attached when present (optionalAuth), never taken from the body.
  api.post(
    '/',
    {
      preHandler: [submitLimit, optionalAuth],
      schema: {
        tags: ['contact-requests'],
        summary: 'Submit a contact / enquiry request',
        body: createContactRequestBodySchema,
        response: {
          201: contactReceiptResponseSchema,
          ...standardErrorResponses,
          502: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, response) => {
      const receipt = await contacts.submit(request.body, {
        ip: request.ip ?? null,
        userId: request.principal?.userId ?? null,
      });
      response.status(201);
      return { success: true as const, data: { reference_no: receipt.referenceNo } };
    },
  );
}

/** Admin follow-up: `/api/v1/admin/contact-requests` (Portal and Organization Admins). */
export function contactRequestsAdminController(api: ApiRouter, deps: AppDependencies): void {
  const contacts = service(deps);
  const tags = ['contact-requests'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/',
    {
      preHandler: requireAccess({ allPermissions: [ContactRequestPermissions.READ] }),
      schema: {
        tags,
        security,
        summary: 'Enquiries of the caller’s organization, newest first',
        query: listContactRequestsQuerySchema,
        response: { 200: paginatedResponseSchema(contactRequestSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const result = await contacts.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: requireAccess({ allPermissions: [ContactRequestPermissions.READ] }),
      schema: {
        tags,
        security,
        summary: 'One enquiry',
        params: contactRequestParamsSchema,
        response: { 200: dataResponseSchema(contactRequestSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await contacts.get(await authenticate(request), request.params.id)),
  );

  api.put(
    '/:id/status',
    {
      preHandler: requireAccess({ allPermissions: [ContactRequestPermissions.MANAGE] }),
      schema: {
        tags,
        security,
        summary: 'Change an enquiry’s follow-up status',
        params: contactRequestParamsSchema,
        body: updateContactStatusBodySchema,
        response: {
          200: dataResponseSchema(contactStatusResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await contacts.updateStatus(await authenticate(request), request.params.id, request.body)),
  );
}

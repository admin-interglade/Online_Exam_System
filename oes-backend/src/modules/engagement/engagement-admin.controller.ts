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
  campaignBodySchema,
  campaignDetailSchema,
  campaignListItemSchema,
  campaignListQuerySchema,
  campaignParamsSchema,
  campaignSchema,
  campaignUpdateBodySchema,
  materialTriggerBodySchema,
  materialTriggerResultSchema,
  noQuerySchema,
  optionsSchema,
  statusBodySchema,
} from './engagement.schemas.js';
import { engagementCampaigns, EngagementPermissions } from './engagement.wiring.js';

const tags = ['engagement'];
const security = [{ sessionCookie: [] }];
const conflicts = { 409: errorResponseSchema, 422: errorResponseSchema };

/**
 * Engagement campaigns for administrators: `/api/v1/admin/engagement-campaigns`
 * (docs/engagement-campaigns-api.md). The organization comes from the session only; another
 * organization's campaign is a 404.
 */
export function engagementAdminController(api: ApiRouter, deps: AppDependencies): void {
  const service = engagementCampaigns(deps);
  const roles = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
  const read = requireAccess({
    anyRole: roles,
    allPermissions: [EngagementPermissions.CAMPAIGNS_READ],
  });
  const manage = requireAccess({
    anyRole: roles,
    allPermissions: [EngagementPermissions.CAMPAIGNS_MANAGE],
  });
  const noStore = (response: { setHeader(name: string, value: string): unknown }) =>
    response.setHeader('Cache-Control', 'private, no-store');

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Engagement campaigns with a performance summary',
        query: campaignListQuerySchema,
        response: {
          200: paginatedResponseSchema(campaignListItemSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      noStore(response);
      const { items, pagination } = await service.list(await authenticate(request), request.query);
      return paginated(items, pagination);
    },
  );

  api.post(
    '/',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Create a campaign (starts as DRAFT)',
        description: '400 with `details[]` for invalid values; 409 CAMPAIGN_NAME_TAKEN.',
        body: campaignBodySchema,
        response: {
          201: dataResponseSchema(campaignSchema),
          ...conflicts,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const campaign = await service.create(await authenticate(request), request.body);
      response.status(201);
      return ok(campaign);
    },
  );

  // Registered before `/:campaignId` so that "options" is not read as an id.
  api.get(
    '/options',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Trigger types with their configuration shapes, channels, templates and limits',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(optionsSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(service.options(await authenticate(request)));
    },
  );

  api.post(
    '/material-reminder/trigger',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Announce a published study material now (idempotent)',
        description:
          'Runs the active new-material campaign (or `campaignId`) for this one material. 422 MATERIAL_NOT_ELIGIBLE when it is not published; 422 CAMPAIGN_INVALID when no suitable campaign.',
        body: materialTriggerBodySchema,
        response: {
          200: dataResponseSchema(materialTriggerResultSchema),
          ...conflicts,
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(await service.triggerMaterialReminder(await authenticate(request), request.body)),
  );

  api.get(
    '/:campaignId',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'A campaign with its last 10 runs',
        params: campaignParamsSchema,
        response: { 200: dataResponseSchema(campaignDetailSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await service.get(await authenticate(request), request.params.campaignId));
    },
  );

  api.put(
    '/:campaignId',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Replace the editable fields (optimistic `version` check)',
        description:
          '409 CAMPAIGN_VERSION_CONFLICT when `version` is stale; edits of an ACTIVE campaign are allowed and audited; messages already queued are unaffected.',
        params: campaignParamsSchema,
        body: campaignUpdateBodySchema,
        response: {
          200: dataResponseSchema(campaignSchema),
          ...conflicts,
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(
        await service.update(await authenticate(request), request.params.campaignId, request.body),
      ),
  );

  api.patch(
    '/:campaignId/status',
    {
      preHandler: manage,
      schema: {
        tags,
        security,
        summary: 'Activate or pause a campaign',
        description: '422 CAMPAIGN_INVALID when the configuration cannot be activated.',
        params: campaignParamsSchema,
        body: statusBodySchema,
        response: {
          200: dataResponseSchema(campaignSchema),
          ...conflicts,
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(
        await service.setStatus(
          await authenticate(request),
          request.params.campaignId,
          request.body.status,
        ),
      ),
  );
}

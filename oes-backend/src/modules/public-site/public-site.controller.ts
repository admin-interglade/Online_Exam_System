import type { Response } from 'express';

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
import { createRateLimiter } from '../../middleware/security.js';

import {
  eligibilityCheckBodySchema,
  eligibilityOptionsSchema,
  eligibilityResultSchema,
  examSchedulesQuerySchema,
  publicCategorySchema,
  publicExamScheduleSchema,
  registrationFeeSchema,
} from './public-site.schemas.js';
import { PublicSiteService } from './public-site.service.js';

/** Public data may be cached briefly by browsers and CDNs; it holds nothing personal. */
function cachePublicly(response: Response): void {
  response.setHeader('cache-control', 'public, max-age=60');
}

/**
 * Public website API: `/api/v1/public/*` (OES-29 landing page, OES-31 calendar and eligibility).
 *
 * PUBLIC (every route): read-only, unauthenticated Visitor access by design. Nothing returned
 * identifies a person; only published exams and allowlisted configuration are exposed. Covered by
 * the global per-IP rate limit; the eligibility check has its own stricter limit.
 */
export function publicSiteController(api: ApiRouter, deps: AppDependencies): void {
  const service = new PublicSiteService({
    db: deps.db,
    config: deps.config,
    tenantSettings: deps.tenantSettings,
  });
  const tags = ['public-site'];
  const errors = { ...standardErrorResponses, 503: errorResponseSchema };
  const eligibilityLimit = createRateLimiter(deps.config.publicSite.eligibilityRateLimit);

  // PUBLIC: landing page fee (OES-29), from the configuration service, never hardcoded.
  api.get(
    '/registration-fee',
    {
      schema: {
        tags,
        summary: 'Current student registration fee',
        response: { 200: dataResponseSchema(registrationFeeSchema), ...errors },
      },
    },
    async (_request, response) => {
      cachePublicly(response);
      return ok(await service.registrationFee());
    },
  );

  // PUBLIC: who each category is for (landing page and eligibility checker).
  api.get(
    '/categories',
    {
      schema: {
        tags,
        summary: 'Active student categories (age and grade groups)',
        response: { 200: dataResponseSchema(publicCategorySchema.array()), ...errors },
      },
    },
    async (_request, response) => {
      cachePublicly(response);
      return ok(await service.categories());
    },
  );

  // PUBLIC: exam calendar (OES-31). Published exams only; status computed on the server.
  api.get(
    '/exam-schedules',
    {
      schema: {
        tags,
        summary: 'Published exam schedules and registration deadlines',
        query: examSchedulesQuerySchema,
        response: { 200: paginatedResponseSchema(publicExamScheduleSchema), ...errors },
      },
    },
    async (request, response) => {
      cachePublicly(response);
      const result = await service.examSchedules(request.query);
      return paginated(result.items, result.pagination);
    },
  );

  // PUBLIC: what the eligibility form offers.
  api.get(
    '/eligibility-options',
    {
      schema: {
        tags,
        summary: 'Grades and exams for the eligibility checker',
        response: { 200: dataResponseSchema(eligibilityOptionsSchema), ...errors },
      },
    },
    async (_request, response) => {
      cachePublicly(response);
      return ok(await service.eligibilityOptions());
    },
  );

  // PUBLIC: eligibility decision. Nothing is stored or logged about the visitor.
  api.post(
    '/eligibility-check',
    {
      preHandler: eligibilityLimit,
      schema: {
        tags,
        summary: 'Which category applies to a date of birth and grade',
        body: eligibilityCheckBodySchema,
        response: { 200: dataResponseSchema(eligibilityResultSchema), ...errors },
      },
    },
    async (request) => ok(await service.checkEligibility(request.body)),
  );
}

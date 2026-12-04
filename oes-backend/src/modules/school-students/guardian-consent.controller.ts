import type { AppDependencies } from '../../app.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { GuardianConsentService } from './guardian-consent.service.js';
import { OWN_CONSENT_GIVE, OWN_CONSENT_READ } from './school-students.permissions.js';
import { giveConsentBodySchema, ownConsentSchema } from './school-students.schemas.js';

/**
 * The signed-in student's guardian consent: `/api/v1/student/guardian-consent` (ADR 0013).
 * Students registered by their school while under the consent age complete it at first sign-in.
 */
export function guardianConsentController(api: ApiRouter, deps: AppDependencies): void {
  const consent = new GuardianConsentService(deps);
  const tags = ['school-students'];
  const security = [{ sessionCookie: [] }];

  api.get(
    '/',
    {
      preHandler: requireAccess(OWN_CONSENT_READ),
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s guardian-consent status and the statement to accept',
        response: { 200: dataResponseSchema(ownConsentSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await consent.get(await authenticate(request))),
  );

  api.post(
    '/',
    {
      preHandler: requireAccess(OWN_CONSENT_GIVE),
      schema: {
        tags,
        security,
        summary: 'Record the guardian’s consent (once; repeating it changes nothing)',
        body: giveConsentBodySchema,
        response: {
          200: dataResponseSchema(ownConsentSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request) =>
      ok(
        await consent.give(await authenticate(request), request.body, {
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
        }),
      ),
  );
}

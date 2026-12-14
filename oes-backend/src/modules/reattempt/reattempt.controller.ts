import { z } from 'zod';

import type { AppDependencies } from '../../app.js';
import { HEADERS } from '../../common/constants/headers.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import type { Principal } from '../../common/security/principal.js';
import { zodIssuesToDetails } from '../../common/validation/schemas.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';

import {
  createOrderResultSchema,
  cycleSchema,
  eligibilitySchema,
  examBodySchema,
  historyItemSchema,
  noQuerySchema,
  registerResultSchema,
  registrationDetailSchema,
  registrationParamsSchema,
} from './reattempt.schemas.js';
import { ReattemptService } from './reattempt.service.js';

export const ReattemptStudentPermissions = { USE: 'reattempt:use' } as const;

/** Whether a student may start an exam now (the exam-attempts eligibility check, wired in). */
export type ExamAccessCheck = (principal: Principal, examId: string) => Promise<boolean>;
export type ExamAccessFactory = (deps: AppDependencies) => ExamAccessCheck;

const tags = ['reattempt'];
const security = [{ sessionCookie: [] }];
const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(100)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const conflicts = { 409: errorResponseSchema, 422: errorResponseSchema };

/**
 * The student's Level 1 re-attempt: `/api/v1/student/exams/level-1/...` (docs/reattempt-api.md).
 * The student is always the session's user. `examAccess` (the exam-attempts eligibility check) is
 * passed in by the module registry so this module never imports exam-attempts.
 */
export function reattemptStudentController(examAccess?: ExamAccessFactory) {
  return (api: ApiRouter, deps: AppDependencies): void => {
    const service = new ReattemptService({
      db: deps.db,
      audit: deps.audit,
      logger: deps.logger.child({ component: 'reattempt' }),
      gateway: deps.integrations.payments,
      timeZone: deps.config.publicSite.timeZone,
      ...(examAccess ? { examAccess: examAccess(deps) } : {}),
    });
    const guard = requireAccess({
      anyRole: [ROLES.STUDENT],
      allPermissions: [ReattemptStudentPermissions.USE],
    });
    const limiter = createRateLimiter({ windowMs: 600_000, max: 120 });
    const noStore = (response: { setHeader(name: string, value: string): unknown }) =>
      response.setHeader('Cache-Control', 'private, no-store');

    api.get(
      '/reattempt-eligibility',
      {
        preHandler: guard,
        schema: {
          tags,
          security,
          summary: 'Whether the student may register for a Level 1 re-attempt, and why not',
          description:
            'Always 200. Decided only on the server with server time; the first failing reason wins.',
          query: noQuerySchema,
          response: { 200: dataResponseSchema(eligibilitySchema), ...standardErrorResponses },
        },
      },
      async (request, response) => {
        noStore(response);
        return ok(await service.eligibility(await authenticate(request)));
      },
    );

    api.get(
      '/reattempt-cycles',
      {
        preHandler: guard,
        schema: {
          tags,
          security,
          summary: 'The exam cycles the student may register for (empty when not eligible)',
          query: noQuerySchema,
          response: { 200: dataResponseSchema(z.array(cycleSchema)), ...standardErrorResponses },
        },
      },
      async (request, response) => {
        noStore(response);
        return ok(await service.cycles(await authenticate(request)));
      },
    );

    api.post(
      '/reattempt/register',
      {
        preHandler: [limiter, guard],
        schema: {
          tags,
          security,
          summary: 'Register for a Level 1 re-attempt (free: confirmed; paid: pending payment)',
          description:
            'Optional header Idempotency-Key (8-100 characters). 201 when created, 200 when the registration already existed. 409 REATTEMPT_NOT_ELIGIBLE (`details[].issue` is the reason code), REGISTRATION_CLOSED.',
          body: examBodySchema,
          response: {
            200: dataResponseSchema(registerResultSchema),
            201: dataResponseSchema(registerResultSchema),
            ...conflicts,
            ...standardErrorResponses,
          },
        },
      },
      async (request, response) => {
        const raw = request.headers[HEADERS.IDEMPOTENCY_KEY];
        let key: string | null = null;
        if (raw !== undefined) {
          const parsed = idempotencyKeySchema.safeParse(raw);
          if (!parsed.success) {
            throw AppError.validation(
              zodIssuesToDetails(parsed.error, `headers.${HEADERS.IDEMPOTENCY_KEY}`),
            );
          }
          key = parsed.data;
        }
        const { result, created } = await service.register(
          await authenticate(request),
          request.body.examId,
          key,
        );
        noStore(response);
        response.status(created ? 201 : 200);
        return ok(result);
      },
    );

    api.post(
      '/reattempt/create-order',
      {
        preHandler: [limiter, guard],
        schema: {
          tags,
          security,
          summary: 'The payment order of the student’s own unpaid re-attempt registration',
          description:
            'Also the retry after a failed payment. 404 REGISTRATION_NOT_FOUND; 409 REGISTRATION_NOT_PAYABLE when it is paid, free or cancelled. Payment is verified by `POST /payments/verify`.',
          body: examBodySchema,
          response: {
            200: dataResponseSchema(createOrderResultSchema),
            201: dataResponseSchema(createOrderResultSchema),
            ...conflicts,
            502: errorResponseSchema,
            ...standardErrorResponses,
          },
        },
      },
      async (request, response) => {
        const { order, created } = await service.createOrder(
          await authenticate(request),
          request.body.examId,
        );
        noStore(response);
        response.status(created ? 201 : 200);
        return ok(order);
      },
    );

    api.get(
      '/reattempt/registration/:registrationId',
      {
        preHandler: guard,
        schema: {
          tags,
          security,
          summary: 'Status of one of the student’s own registrations',
          params: registrationParamsSchema,
          response: {
            200: dataResponseSchema(registrationDetailSchema),
            ...standardErrorResponses,
          },
        },
      },
      async (request, response) => {
        noStore(response);
        return ok(
          await service.registrationDetail(
            await authenticate(request),
            request.params.registrationId,
          ),
        );
      },
    );

    api.get(
      '/attempt-history',
      {
        preHandler: guard,
        schema: {
          tags,
          security,
          summary: 'The student’s Level 1 attempts in order (results only when published)',
          query: noQuerySchema,
          response: {
            200: dataResponseSchema(z.array(historyItemSchema)),
            ...standardErrorResponses,
          },
        },
      },
      async (request, response) => {
        noStore(response);
        return ok(await service.history(await authenticate(request)));
      },
    );
  };
}

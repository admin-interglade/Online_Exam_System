import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  ok,
  paginated,
  paginatedResponseSchema,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { QuestionBankPermissions } from './question-bank.permissions.js';
import {
  listQuestionsQuerySchema,
  questionDetailSchema,
  questionOptionsSchema,
  questionParamsSchema,
  questionSummarySchema,
  reviewQuestionsBodySchema,
  reviewResultSchema,
  updateQuestionBodySchema,
} from './question-bank.schemas.js';
import { QuestionBankService } from './question-bank.service.js';

/** Question bank review for central admins: `/api/v1/admin/questions`. */
export function questionBankController(api: ApiRouter, deps: AppDependencies): void {
  const service = new QuestionBankService({ db: deps.db, audit: deps.audit });
  const tags = ['question-bank'];
  const security = [{ sessionCookie: [] }];
  const anyRole = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
  const canRead = requireAccess({ allPermissions: [QuestionBankPermissions.READ], anyRole });
  const canManage = requireAccess({
    allPermissions: [QuestionBankPermissions.READ, QuestionBankPermissions.MANAGE],
    anyRole,
  });
  const canReview = requireAccess({
    allPermissions: [QuestionBankPermissions.READ, QuestionBankPermissions.REVIEW],
    anyRole,
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Questions of the organization, newest first, with review filters',
        query: listQuestionsQuerySchema,
        response: {
          200: paginatedResponseSchema(questionSummarySchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request) => {
      const result = await service.list(await authenticate(request), request.query);
      return paginated(result.items, result.pagination);
    },
  );

  api.get(
    '/options',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Filter options: categories, levels, topics, statuses and counts per status',
        response: { 200: dataResponseSchema(questionOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.options(await authenticate(request))),
  );

  api.post(
    '/review',
    {
      preHandler: canReview,
      schema: {
        tags,
        security,
        summary: 'Approve or reject up to 500 questions; each is updated or skipped with a reason',
        description:
          'PENDING_REVIEW / DRAFT → APPROVED or REJECTED; REJECTED → APPROVED. Approved questions are never rejected. A reason is required to reject.',
        body: reviewQuestionsBodySchema,
        response: { 200: dataResponseSchema(reviewResultSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await service.review(await authenticate(request), request.body)),
  );

  api.get(
    '/:questionId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One question with its answer key, options and review details',
        params: questionParamsSchema,
        response: { 200: dataResponseSchema(questionDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await service.get(await authenticate(request), request.params.questionId)),
  );

  api.patch(
    '/:questionId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Correct a question before approval; after approval only isActive may change',
        description:
          '`expectedUpdatedAt` must be the `updatedAt` you read (409 CONFLICT otherwise). Changing anything but isActive on an APPROVED question is 409 QUESTION_REVIEW_LOCKED.',
        params: questionParamsSchema,
        body: updateQuestionBodySchema,
        response: { 200: dataResponseSchema(questionDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(
        await service.update(await authenticate(request), request.params.questionId, request.body),
      ),
  );
}

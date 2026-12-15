import express, { type Response } from 'express';

import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { IMPORT_LIMITS } from './question-import.rules.js';
import {
  importParamsSchema,
  importResultSchema,
  reportQuerySchema,
  templateQuerySchema,
} from './question-import.schemas.js';
import { type DownloadFile, QuestionImportService } from './question-import.service.js';

/** `questions:read` / `questions:manage` exist in the OES-1 matrix (Portal and Organization Admin). */
export const QuestionImportPermissions = {
  READ: 'questions:read',
  MANAGE: 'questions:manage',
} as const;

function sendFile(response: Response, file: DownloadFile): undefined {
  response
    .status(200)
    .type(file.contentType)
    .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
    .set('Cache-Control', 'no-store')
    .set('X-Content-Type-Options', 'nosniff')
    .send(file.body);
  return undefined;
}

/** Bulk question import for Portal Admins: `/api/v1/admin/question-imports`. */
export function questionImportController(api: ApiRouter, deps: AppDependencies): void {
  const imports = new QuestionImportService({
    db: deps.db,
    audit: deps.audit,
    storage: deps.integrations.storage,
    settings: deps.tenantSettings,
  });
  const tags = ['question-import'];
  const security = [{ sessionCookie: [] }];
  const canManage = requireAccess({
    allPermissions: [QuestionImportPermissions.READ, QuestionImportPermissions.MANAGE],
    anyRole: [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN],
  });
  // The question file, the optional image ZIP and the multipart framing.
  const upload = express.raw({
    type: 'multipart/form-data',
    limit: IMPORT_LIMITS.maxFileBytes + IMPORT_LIMITS.maxZipBytes + 1024 * 1024,
  });
  const uploadErrors = {
    ...standardErrorResponses,
    413: errorResponseSchema,
    415: errorResponseSchema,
    422: errorResponseSchema,
  };
  const body = (request: { body: unknown; headers: { 'content-type'?: string | undefined } }) => {
    const raw = request.body;
    const type = request.headers['content-type'];
    if (!(raw instanceof Buffer) || !type) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
        message: 'Send multipart/form-data with a "file" part and an optional "images" part.',
        details: [{ field: 'file', issue: 'Choose the question file to upload.' }],
      });
    }
    return { raw, type };
  };

  api.get(
    '/template',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Download the question import template (.xlsx with instructions, or .csv)',
        query: templateQuerySchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      await authenticate(request);
      sendFile(response, await imports.template(request.query.format));
    },
  );

  api.post(
    '/preview',
    {
      preHandler: [canManage, upload],
      schema: {
        tags,
        security,
        summary: 'Check a question file row by row. Nothing is saved.',
        description:
          'multipart/form-data: `file` (.xlsx or .csv) and optional `images` (ZIP). File-level problems are 413/415/422 with `details[].field` (`file`, `file.columns`, `images`).',
        response: { 200: dataResponseSchema(importResultSchema), ...uploadErrors },
      },
    },
    async (request) => {
      const { raw, type } = body(request);
      return ok(await imports.preview(await authenticate(request), raw, type));
    },
  );

  api.post(
    '/',
    {
      preHandler: [canManage, upload],
      schema: {
        tags,
        security,
        summary: 'Import a question file: valid rows are saved as PENDING_REVIEW questions',
        description:
          'multipart/form-data: `file`, optional `images` and optional `autoApprove` ("true" saves the questions as APPROVED; 403 unless the caller has `questions:review` and the `questions.import-auto-approve` setting is on). Partial import: invalid rows and exact duplicates are skipped and reported. Identical files uploaded again within 24 hours of a successful import return that import (`replayed`: true).',
        response: {
          200: dataResponseSchema(importResultSchema),
          201: dataResponseSchema(importResultSchema),
          ...uploadErrors,
        },
      },
    },
    async (request, response) => {
      const { raw, type } = body(request);
      const result = await imports.import(await authenticate(request), raw, type);
      response.status(result.replayed ? 200 : 201);
      return ok(result);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'A finished import with its row results (also resolves a timed-out upload)',
        params: importParamsSchema,
        response: { 200: dataResponseSchema(importResultSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await imports.get(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/error-report',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Download the error report of an import (.csv or .xlsx)',
        params: importParamsSchema,
        query: reportQuerySchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) =>
      sendFile(
        response,
        await imports.report(await authenticate(request), request.params.id, request.query.format),
      ),
  );
}

import express, { type Response } from 'express';

import type { AppDependencies } from '../../app.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { SCHOOL_STUDENTS_MANAGE } from '../school-students/index.js';

import { ACCEPTED_CONTENT_TYPES } from './bulk-upload.files.js';
import {
  commitBodySchema,
  commitResultSchema,
  listRowsQuerySchema,
  listUploadsQuerySchema,
  noQuerySchema,
  reportQuerySchema,
  templateQuerySchema,
  uploadDetailSchema,
  uploadOptionsSchema,
  uploadPageSchema,
  uploadParamsSchema,
  uploadQuerySchema,
  uploadRowPageSchema,
} from './bulk-uploads.schemas.js';
import { BulkUploadsService, type DownloadFile } from './bulk-uploads.service.js';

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

/**
 * Bulk student registration: `/api/v1/school-admin/bulk-uploads/*` (ADR 0013). School Admins
 * only (`students:manage`, school-scoped). The school is the session's; no route accepts a
 * school id, and another school's upload is 404.
 */
export function bulkUploadsController(api: ApiRouter, deps: AppDependencies): void {
  const uploads = new BulkUploadsService(deps);
  const canManage = requireAccess(SCHOOL_STUDENTS_MANAGE);
  const tags = ['school-bulk-uploads'];
  const security = [{ sessionCookie: [] }];
  const stateResponses = {
    ...standardErrorResponses,
    409: errorResponseSchema,
  };
  // Raw file bodies for uploads only; the size limit applies while streaming.
  const fileBody = express.raw({
    type: [...ACCEPTED_CONTENT_TYPES],
    limit: deps.config.bulkUploads.maxBytes,
  });

  api.get(
    '/options',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Upload limits, template columns and policies for the bulk registration screen',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(uploadOptionsSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      await uploads.template(await authenticate(request), 'csv');
      return ok(uploads.options());
    },
  );

  api.get(
    '/template',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary:
          'Download the registration template (.xlsx with instructions and dropdowns, or .csv)',
        query: templateQuerySchema,
        response: standardErrorResponses,
      },
    },
    async (request, response) =>
      sendFile(response, await uploads.template(await authenticate(request), request.query.format)),
  );

  api.get(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary:
          'Upload history of the school, newest first (filter by date, status, name or job id)',
        query: listUploadsQuerySchema,
        response: { 200: dataResponseSchema(uploadPageSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await uploads.list(await authenticate(request), request.query)),
  );

  api.post(
    '/',
    {
      preHandler: [canManage, fileBody],
      schema: {
        tags,
        security,
        summary: 'Upload a file and get its validation preview (no student is created yet)',
        description:
          'Send the raw .xlsx or .csv bytes as the body (Content-Type of the file, or application/octet-stream) with `fileName` in the query. `parentUploadId` marks a corrected file of an earlier upload’s failed rows.',
        query: uploadQuerySchema,
        response: {
          201: dataResponseSchema(uploadDetailSchema),
          413: errorResponseSchema,
          415: errorResponseSchema,
          422: errorResponseSchema,
          ...stateResponses,
        },
      },
    },
    async (request, response) => {
      const body: unknown = request.body;
      if (!(body instanceof Buffer)) {
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
          message: 'Send the .xlsx or .csv file as the request body.',
        });
      }
      const upload = await uploads.upload(await authenticate(request), {
        body,
        fileName: request.query.fileName,
        parentUploadId: request.query.parentUploadId,
      });
      response.status(201);
      return ok(upload);
    },
  );

  api.get(
    '/:id',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'One upload: summary, status, progress, notifications, retries and actions',
        params: uploadParamsSchema,
        query: noQuerySchema,
        response: { 200: dataResponseSchema(uploadDetailSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await uploads.get(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/rows',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Row-level validation and processing results, by original row number',
        params: uploadParamsSchema,
        query: listRowsQuerySchema,
        response: { 200: dataResponseSchema(uploadRowPageSchema), ...standardErrorResponses },
      },
    },
    async (request) =>
      ok(await uploads.rows(await authenticate(request), request.params.id, request.query)),
  );

  api.post(
    '/:id/commit',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Confirm the upload: valid rows are registered in the background',
        description:
          'Idempotent: confirming an upload that is already queued, processing or done changes nothing (`alreadyConfirmed`).',
        params: uploadParamsSchema,
        body: commitBodySchema,
        response: { 200: dataResponseSchema(commitResultSchema), ...stateResponses },
      },
    },
    async (request) => ok(await uploads.confirm(await authenticate(request), request.params.id)),
  );

  api.post(
    '/:id/cancel',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Cancel an upload that is waiting for confirmation',
        params: uploadParamsSchema,
        response: { 200: dataResponseSchema(uploadDetailSchema), ...stateResponses },
      },
    },
    async (request) => ok(await uploads.cancel(await authenticate(request), request.params.id)),
  );

  api.get(
    '/:id/report',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Download a row-level report: validation errors, results, or failed rows to fix',
        params: uploadParamsSchema,
        query: reportQuerySchema,
        response: stateResponses,
      },
    },
    async (request, response) =>
      sendFile(
        response,
        await uploads.report(
          await authenticate(request),
          request.params.id,
          request.query.type,
          request.query.format,
        ),
      ),
  );
}

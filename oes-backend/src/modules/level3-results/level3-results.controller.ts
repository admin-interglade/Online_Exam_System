import express, { type Response } from 'express';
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
import { level3Deps } from '../level3/index.js';

import { Level3AttendanceService } from './level3-attendance.service.js';
import { Level3ImportService, type XlsxFile } from './level3-import.service.js';
import { Level3RankingService } from './level3-ranking.service.js';
import {
  attendanceListQuerySchema,
  attendanceListSchema,
  attendanceScopeQuerySchema,
  attendanceSummarySchema,
  calculateResultSchema,
  certificateListQuerySchema,
  certificateListSchema,
  certificateNumberParamsSchema,
  certificateVerificationSchema,
  confirmImportBodySchema,
  confirmImportResultSchema,
  correctBodySchema,
  examBodySchema,
  examQuerySchema,
  finalizeAttendanceBodySchema,
  finalizeAttendanceResultSchema,
  finalizeResultsResultSchema,
  importParamsSchema,
  importResultSchema,
  leaderboardQuerySchema,
  leaderboardSchema,
  manualBodySchema,
  publishResultSchema,
  rankingListQuerySchema,
  rankingListSchema,
  resultConfigSchema,
  resultDetailSchema,
  resultListQuerySchema,
  resultListSchema,
  resultParamsSchema,
  savedResultSchema,
  saveResultBodySchema,
  saveResultConfigBodySchema,
  scanBodySchema,
  scanResultSchema,
  studentResultParamsSchema,
  studentResultSchema,
} from './level3-results.schemas.js';
import { Level3ResultsService } from './level3-results.service.js';
import { readImportUpload } from './level3-results.upload.js';
import { Level3ResultsStudentService } from './level3-results-student.service.js';

const SCHOOL_AND_CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN, ROLES.SCHOOL_ADMIN];
const CENTRAL = [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN];
const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };
const noQuery = z.object({});
const UPLOAD_LIMIT = 5 * 1024 * 1024 + 1024 * 1024;

function sendFile(
  response: Response,
  file: XlsxFile | { fileName: string; contentType: string; body: Buffer },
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
 * Level 3 attendance, results, ranking, publication and certificates for administrators:
 * `/api/v1/admin/exams/level-3` (docs/level3-results-api.md). Reads are open to a school
 * administrator for their own school; every change needs a central administrator, and the
 * correction of finalized records needs `level3:correct`.
 */
export function level3ResultsAdminController(api: ApiRouter, deps: AppDependencies): void {
  const shared = level3Deps(deps);
  const attendance = new Level3AttendanceService(shared);
  const results = new Level3ResultsService(shared);
  const imports = new Level3ImportService(shared);
  const ranking = new Level3RankingService(shared);
  const tags = ['level-3-results'];
  const canRead = requireAccess({ allPermissions: ['exams:read'], anyRole: SCHOOL_AND_CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['exams:read', 'exams:manage'],
    anyRole: CENTRAL,
  });
  const canCorrect = requireAccess({
    allPermissions: ['exams:read', 'exams:manage', 'level3:correct'],
    anyRole: CENTRAL,
  });
  const upload = express.raw({ type: 'multipart/form-data', limit: UPLOAD_LIMIT });
  const noStore = (response: Response) => response.setHeader('Cache-Control', 'private, no-store');

  // --- attendance -----------------------------------------------------------------------------
  api.get(
    '/attendance/summary',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Attendance summary of an exam, venue or slot',
        query: attendanceScopeQuerySchema,
        response: { 200: dataResponseSchema(attendanceSummarySchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await attendance.summary(await authenticate(request), request.query));
    },
  );

  api.get(
    '/attendance/students',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The allocated students with their attendance',
        query: attendanceListQuerySchema,
        response: { 200: dataResponseSchema(attendanceListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await attendance.list(await authenticate(request), request.query));
    },
  );

  api.post(
    '/attendance/scan',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Mark a student present from the admit card QR code',
        description:
          '409 ATTENDANCE_ALREADY_MARKED for a repeated scan (no second record); 409 WRONG_SLOT, WRONG_EXAM, ADMIT_CARD_INVALID or OUTSIDE_SCAN_WINDOW when the card does not fit.',
        body: scanBodySchema,
        response: { 200: dataResponseSchema(scanResultSchema), ...errors },
      },
    },
    async (request) => ok(await attendance.scan(await authenticate(request), request.body)),
  );

  api.post(
    '/attendance/manual',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Mark a student present or absent by hand (reason required)',
        description:
          'Changing a finalized record, or PRESENT to ABSENT, needs `level3:correct` (403 CORRECTION_REQUIRED).',
        body: manualBodySchema,
        response: { 200: dataResponseSchema(scanResultSchema), ...errors },
      },
    },
    async (request) => ok(await attendance.mark(await authenticate(request), request.body)),
  );

  api.post(
    '/attendance/finalize',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Finalize attendance (after the slots ended): locks it from normal edits',
        body: finalizeAttendanceBodySchema,
        response: { 200: dataResponseSchema(finalizeAttendanceResultSchema), ...errors },
      },
    },
    async (request) => ok(await attendance.finalize(await authenticate(request), request.body)),
  );

  // --- result configuration -------------------------------------------------------------------
  api.get(
    '/results/config',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The Level 3 result, ranking and publication settings (with defaults)',
        query: examQuerySchema,
        response: { 200: dataResponseSchema(resultConfigSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await results.getConfig(await authenticate(request), request.query.examId));
    },
  );

  api.put(
    '/results/config',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Save the Level 3 result settings',
        body: saveResultConfigBodySchema,
        response: { 200: dataResponseSchema(resultConfigSchema), ...errors },
      },
    },
    async (request) => ok(await results.saveConfig(await authenticate(request), request.body)),
  );

  // --- import (fixed paths before the :studentId route) ---------------------------------------
  api.get(
    '/results/import-template',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Download the Excel template of the exam (present students pre-filled)',
        query: examQuerySchema,
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(response, await imports.template(await authenticate(request), request.query.examId));
      return undefined;
    },
  );

  api.post(
    '/results/import',
    {
      preHandler: [canManage, upload],
      schema: {
        tags,
        security,
        summary: 'Upload and validate a result Excel file (nothing is saved until confirmed)',
        description:
          'multipart/form-data: `examId` and `file` (.xlsx, up to 5 MB and 5000 rows). Row errors are in the response; file-level problems are 400, 413 or 415.',
        response: {
          201: dataResponseSchema(importResultSchema),
          413: errorResponseSchema,
          415: errorResponseSchema,
          ...errors,
        },
      },
    },
    async (request, response) => {
      const { examId, file } = await readImportUpload(
        request.body,
        request.headers['content-type'],
      );
      const principal = await authenticate(request);
      response.status(201);
      return ok(await imports.upload(principal, examId, file));
    },
  );

  api.get(
    '/results/import/:importId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'The validation result of an import (first 200 row errors)',
        params: importParamsSchema,
        query: noQuery,
        response: { 200: dataResponseSchema(importResultSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await imports.get(await authenticate(request), request.params.importId));
    },
  );

  api.get(
    '/results/import/:importId/errors',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Download the full validation error report (.xlsx)',
        params: importParamsSchema,
        query: noQuery,
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(
        response,
        await imports.errorReport(await authenticate(request), request.params.importId),
      );
      return undefined;
    },
  );

  api.post(
    '/results/import/:importId/confirm',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Confirm a validated import: valid rows are saved as draft results',
        description:
          'Idempotent. With invalid rows the import is refused (409 IMPORT_HAS_ERRORS) unless `allowPartial` is true and the exam allows partial imports.',
        params: importParamsSchema,
        body: confirmImportBodySchema,
        response: { 200: dataResponseSchema(confirmImportResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await imports.confirm(
          await authenticate(request),
          request.params.importId,
          request.body.allowPartial,
        ),
      ),
  );

  // --- results --------------------------------------------------------------------------------
  api.post(
    '/results/finalize',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Finalize the results (read-only afterwards; idempotent)',
        body: examBodySchema,
        response: { 200: dataResponseSchema(finalizeResultsResultSchema), ...errors },
      },
    },
    async (request) => ok(await results.finalize(await authenticate(request), request.body.examId)),
  );

  api.post(
    '/results/publish',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Publish results, leaderboard and certificates (idempotent)',
        body: examBodySchema,
        response: { 200: dataResponseSchema(publishResultSchema), ...errors },
      },
    },
    async (request) => ok(await ranking.publish(await authenticate(request), request.body.examId)),
  );

  api.get(
    '/results',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The allocated students with their attendance and result entry status',
        query: resultListQuerySchema,
        response: { 200: dataResponseSchema(resultListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await results.list(await authenticate(request), request.query));
    },
  );

  api.post(
    '/results',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Save one student result as a draft',
        body: saveResultBodySchema,
        response: { 200: dataResponseSchema(savedResultSchema), ...errors },
      },
    },
    async (request) => ok(await results.save(await authenticate(request), request.body)),
  );

  api.put(
    '/results/:resultId/correct',
    {
      preHandler: canCorrect,
      schema: {
        tags,
        security,
        summary: 'Correct a finalized result (versioned, reason required)',
        params: resultParamsSchema,
        body: correctBodySchema,
        response: { 200: dataResponseSchema(savedResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await results.correct(await authenticate(request), request.params.resultId, request.body)),
  );

  api.get(
    '/results/:studentId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'One student’s result entry state',
        params: studentResultParamsSchema,
        query: examQuerySchema,
        response: { 200: dataResponseSchema(resultDetailSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(
        await results.detail(
          await authenticate(request),
          request.query.examId,
          request.params.studentId,
        ),
      );
    },
  );

  // --- ranking and certificates ---------------------------------------------------------------
  api.post(
    '/rankings/calculate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Calculate the ranking from the finalized results',
        body: examBodySchema,
        response: { 200: dataResponseSchema(calculateResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(await ranking.calculate(await authenticate(request), request.body.examId)),
  );

  api.get(
    '/rankings',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The calculated ranking',
        query: rankingListQuerySchema,
        response: { 200: dataResponseSchema(rankingListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await ranking.list(await authenticate(request), request.query));
    },
  );

  api.get(
    '/certificates',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The issued certificates of the exam',
        query: certificateListQuerySchema,
        response: { 200: dataResponseSchema(certificateListSchema), ...errors },
      },
    },
    async (request, response) => {
      noStore(response);
      return ok(await ranking.certificates(await authenticate(request), request.query));
    },
  );
}

/** The student's Level 3 result: `/api/v1/student/exams/level-3`. */
export function level3ResultsStudentController(api: ApiRouter, deps: AppDependencies): void {
  const student = new Level3ResultsStudentService(level3Deps(deps));
  const tags = ['level-3-results'];
  const canView = requireAccess({ allPermissions: ['exams:read'], anyRole: [ROLES.STUDENT] });

  api.get(
    '/result',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s published Level 3 result',
        response: { 200: dataResponseSchema(studentResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await student.result(await authenticate(request)));
    },
  );

  api.get(
    '/certificate',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'Download the signed-in student’s own certificate (application/pdf)',
        response: errors,
      },
    },
    async (request, response) => {
      sendFile(response, await student.certificate(await authenticate(request)));
      return undefined;
    },
  );

  api.get(
    '/leaderboard',
    {
      preHandler: canView,
      schema: {
        tags,
        security,
        summary: 'The Level 3 leaderboard (published results only)',
        query: leaderboardQuerySchema,
        response: { 200: dataResponseSchema(leaderboardSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await student.studentLeaderboard(await authenticate(request), request.query));
    },
  );
}

/** Public leaderboard: `/api/v1/public/exams/level-3/leaderboard` (only when set to PUBLIC). */
export function level3ResultsPublicController(api: ApiRouter, deps: AppDependencies): void {
  const student = new Level3ResultsStudentService(level3Deps(deps));
  const limit = createRateLimiter({ windowMs: 60_000, max: 60 });

  api.get(
    '/leaderboard',
    {
      preHandler: limit,
      schema: {
        tags: ['level-3-results'],
        summary: 'The public Level 3 leaderboard (names shortened; 404 unless public)',
        query: leaderboardQuerySchema,
        response: { 200: dataResponseSchema(leaderboardSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      return ok(await student.publicLeaderboard(request.query));
    },
  );
}

/** Public certificate verification: `/api/v1/certificates/verify/:certificateNumber`. */
export function certificateVerificationController(api: ApiRouter, deps: AppDependencies): void {
  const student = new Level3ResultsStudentService(level3Deps(deps));
  const limit = createRateLimiter({ windowMs: 60_000, max: 60 });

  api.get(
    '/verify/:certificateNumber',
    {
      preHandler: limit,
      schema: {
        tags: ['level-3-results'],
        summary: 'Verify a certificate (public, rate limited; only what validates it)',
        params: certificateNumberParamsSchema,
        response: {
          200: dataResponseSchema(certificateVerificationSchema),
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      return ok(await student.verifyCertificate(request.params.certificateNumber));
    },
  );
}

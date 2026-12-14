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
import { createRateLimiter } from '../../middleware/security.js';
import { ExamEvaluationService } from '../exam-evaluation/index.js';

import {
  adminCertificateDetailSchema,
  adminCertificateSchema,
  adminListQuerySchema,
  attemptParamsSchema,
  certificateParamsSchema,
  certificateStatusBodySchema,
  createTemplateBodySchema,
  downloadLinkSchema,
  fileParamsSchema,
  regenerateBodySchema,
  regenerateResultSchema,
  scorecardSchema,
  studentCertificateSchema,
  templateListQuerySchema,
  templateParamsSchema,
  templateSaveResultSchema,
  templateSchema,
  templateStatusBodySchema,
  updateTemplateBodySchema,
  verificationSchema,
  verifyParamsSchema,
} from './certificates.schemas.js';
import { CertificatesService } from './certificates.service.js';

export function certificatesService(deps: AppDependencies): CertificatesService {
  const timeZone = deps.config.publicSite.timeZone;
  return new CertificatesService({
    db: deps.db,
    audit: deps.audit,
    storage: deps.integrations.storage,
    settings: deps.tenantSettings,
    logger: deps.logger.child({ component: 'certificates' }),
    // The published result, with its own role, ownership and publication checks.
    results: new ExamEvaluationService({
      db: deps.db,
      audit: deps.audit,
      settings: deps.tenantSettings,
      timeZone,
    }),
    config: {
      publicApiUrl: deps.config.certificates.publicApiUrl,
      verifyUrl: deps.config.certificates.verifyUrl,
      linkTtlSeconds: deps.config.certificates.linkTtlSeconds,
      timeZone,
      cookieSecret: deps.config.security.cookieSecret,
    },
  });
}

const security = [{ sessionCookie: [] }];
const errors = { 409: errorResponseSchema, ...standardErrorResponses };
const CENTRAL = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN];
const NO_STORE = 'private, no-store';

/** `/api/v1/student/exam-attempts/:attemptId/scorecard` (next to the result routes). */
export function studentScorecardController(api: ApiRouter, deps: AppDependencies): void {
  const service = certificatesService(deps);
  api.get(
    '/:attemptId/scorecard',
    {
      preHandler: requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] }),
      schema: {
        tags: ['certificates'],
        security,
        summary: 'A short-lived download link to the official scorecard of a published result',
        description:
          '404 ATTEMPT_NOT_FOUND for an attempt that is not yours, 409 RESULT_NOT_PUBLISHED before publication, 409 RESULT_DOWNLOAD_UNAVAILABLE when downloads are off.',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(scorecardSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.scorecard(await authenticate(request), request.params.attemptId));
    },
  );
}

/** `/api/v1/student/certificates`: the student's own certificates. */
export function studentCertificatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = certificatesService(deps);
  const student = requireAccess({ allPermissions: ['results:read'], anyRole: [ROLES.STUDENT] });
  const tags = ['certificates'];

  api.get(
    '/',
    {
      preHandler: student,
      schema: {
        tags,
        security,
        summary: "The student's own certificates (superseded copies are not listed)",
        response: { 200: dataResponseSchema(studentCertificateSchema.array()), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.studentCertificates(await authenticate(request)));
    },
  );

  api.get(
    '/:certificateId/download',
    {
      preHandler: student,
      schema: {
        tags,
        security,
        summary: 'A short-lived download link to an issued certificate of your own',
        description:
          '404 CERTIFICATE_NOT_FOUND (also for another student’s certificate), 409 CERTIFICATE_NOT_ISSUED, 409 CERTIFICATE_REVOKED.',
        params: certificateParamsSchema,
        response: { 200: dataResponseSchema(downloadLinkSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(
        await service.studentDownload(await authenticate(request), request.params.certificateId),
      );
    },
  );
}

/**
 * `/api/v1/certificates`: public verification and signed file delivery.
 *
 * PUBLIC (both routes): verification shows only what is needed to check a certificate (no
 * contact, address, account, payment or answer data) and has its own rate limit against
 * enumeration; a file is served only for a valid, unexpired HMAC-signed link.
 */
export function publicCertificatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = certificatesService(deps);
  const tags = ['certificates'];
  const verifyLimit = createRateLimiter(deps.config.certificates.verifyRateLimit);

  // PUBLIC: certificate verification (QR code / typed certificate number).
  api.get(
    '/verify/:certificateNumber',
    {
      preHandler: verifyLimit,
      schema: {
        tags,
        summary: 'Verify a certificate: VALID, REVOKED or SUPERSEDED; 404 when unknown',
        params: verifyParamsSchema,
        response: { 200: dataResponseSchema(verificationSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      return ok(await service.verify(request.params.certificateNumber));
    },
  );

  // PUBLIC: the signed, short-lived link IS the authorization (it names no storage path).
  api.get(
    '/files/:token',
    {
      schema: {
        tags,
        summary: 'Download the PDF behind a signed link (application/pdf)',
        description: '404 for an invalid link, 410 DOWNLOAD_LINK_EXPIRED once it has expired.',
        params: fileParamsSchema,
        response: { 410: errorResponseSchema, ...errors },
      },
    },
    async (request, response) => {
      const file = await service.file(request.params.token);
      response
        .status(200)
        .type(file.contentType)
        .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .set('Cache-Control', NO_STORE)
        .set('X-Content-Type-Options', 'nosniff')
        .set('Referrer-Policy', 'no-referrer')
        .send(Buffer.from(file.body));
      return undefined;
    },
  );
}

/** `/api/v1/admin/certificate-templates` (Organization and Portal Admin). */
export function certificateTemplatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = certificatesService(deps);
  const tags = ['certificates'];
  const canRead = requireAccess({ allPermissions: ['certificates:read'], anyRole: CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['certificate-templates:manage'],
    anyRole: CENTRAL,
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Certificate templates (latest versions, or every version with includeHistory)',
        query: templateListQuerySchema,
        response: { 200: dataResponseSchema(templateSchema.array()), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(await service.listTemplates(await authenticate(request), request.query));
    },
  );

  api.post(
    '/',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary:
          'Create a template (version 1); ACTIVE deactivates the other one of its type and level',
        body: createTemplateBodySchema,
        response: { 201: dataResponseSchema(templateSaveResultSchema), ...errors },
      },
    },
    async (request, response) => {
      const result = await service.createTemplate(await authenticate(request), request.body);
      response.status(201);
      return ok(result);
    },
  );

  api.put(
    '/:templateId',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Edit a template; a version that issued certificates becomes a new version',
        description:
          '`versioned: true` in the answer when a new version was created. 409 TEMPLATE_VERSION_CONFLICT when `templateVersion` is not the latest version.',
        params: templateParamsSchema,
        body: updateTemplateBodySchema,
        response: { 200: dataResponseSchema(templateSaveResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.updateTemplate(
          await authenticate(request),
          request.params.templateId,
          request.body,
        ),
      ),
  );

  api.patch(
    '/:templateId/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Activate or deactivate the latest version of a template',
        params: templateParamsSchema,
        body: templateStatusBodySchema,
        response: { 200: dataResponseSchema(templateSaveResultSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.setTemplateStatus(
          await authenticate(request),
          request.params.templateId,
          request.body.status,
        ),
      ),
  );
}

/** `/api/v1/admin/certificates` (Organization and Portal Admin). */
export function adminCertificatesController(api: ApiRouter, deps: AppDependencies): void {
  const service = certificatesService(deps);
  const tags = ['certificates'];
  const canRead = requireAccess({ allPermissions: ['certificates:read'], anyRole: CENTRAL });
  const canManage = requireAccess({
    allPermissions: ['certificates:read', 'certificates:manage'],
    anyRole: CENTRAL,
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Issued certificates: search, filters, generation failures',
        query: adminListQuerySchema,
        response: {
          200: paginatedResponseSchema(adminCertificateSchema),
          ...errors,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      const { items, pagination } = await service.adminList(
        await authenticate(request),
        request.query,
      );
      return paginated(items, pagination);
    },
  );

  api.get(
    '/:certificateId',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'Certificate details, history and a short-lived download link',
        params: certificateParamsSchema,
        response: { 200: dataResponseSchema(adminCertificateDetailSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', NO_STORE);
      return ok(
        await service.adminDetail(await authenticate(request), request.params.certificateId),
      );
    },
  );

  api.post(
    '/:certificateId/regenerate',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Regenerate (new revision) an issued certificate, or retry a failed generation',
        params: certificateParamsSchema,
        body: regenerateBodySchema,
        response: { 202: dataResponseSchema(regenerateResultSchema), ...errors },
      },
    },
    async (request, response) => {
      const result = await service.regenerate(
        await authenticate(request),
        request.params.certificateId,
        request.body.reason,
      );
      response.status(202);
      return ok(result);
    },
  );

  api.patch(
    '/:certificateId/status',
    {
      preHandler: canManage,
      schema: {
        tags,
        security,
        summary: 'Revoke a certificate (with a reason); the record is kept',
        params: certificateParamsSchema,
        body: certificateStatusBodySchema,
        response: { 200: dataResponseSchema(adminCertificateDetailSchema), ...errors },
      },
    },
    async (request) =>
      ok(
        await service.revoke(
          await authenticate(request),
          request.params.certificateId,
          request.body.reason,
        ),
      ),
  );
}

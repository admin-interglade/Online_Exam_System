import type { AppDependencies } from '../../app.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import { dataResponseSchema, ok, standardErrorResponses } from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';

import { studentProfileSchema, updateStudentProfileBodySchema } from './student-profile.schemas.js';
import { StudentProfileService } from './student-profile.service.js';

/** HTTP layer for R8 and R9: `/api/v1/student/profile`. */
export function studentProfileController(api: ApiRouter, deps: AppDependencies): void {
  const service = new StudentProfileService({
    db: deps.db,
    storage: deps.integrations.storage,
    audit: deps.audit,
  });
  const tags = ['student-profile'];
  const security = [{ sessionCookie: [] }];
  // R8 reads the student's own profile (`students:read`, self scope); R9 needs its own grant.
  const canRead = requireAccess({ anyRole: [ROLES.STUDENT], allPermissions: ['students:read'] });
  const canUpdate = requireAccess({
    anyRole: [ROLES.STUDENT],
    allPermissions: ['student-profile:update'],
  });

  api.get(
    '/',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'R8: profile of the signed-in student (no student id is accepted)',
        response: { 200: dataResponseSchema(studentProfileSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.getProfile(await authenticate(request)));
    },
  );

  api.put(
    '/',
    {
      preHandler: canUpdate,
      schema: {
        tags,
        security,
        summary:
          'R9: update the editable fields (email, mobile, parent/guardian name, address, photo)',
        body: updateStudentProfileBodySchema,
        response: { 200: dataResponseSchema(studentProfileSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.updateProfile(await authenticate(request), request.body));
    },
  );

  // Serves the photo that R8 references (`photo.url`). It is not an upload API: the photo is
  // written only through R9. Only the student themselves can fetch it.
  api.get(
    '/photo',
    {
      preHandler: canRead,
      schema: {
        tags,
        security,
        summary: 'The signed-in student’s profile photo (the file R8 `photo.url` points to)',
        response: standardErrorResponses,
      },
    },
    async (request, response) => {
      const photo = await service.getPhoto(await authenticate(request));
      if (!photo) throw AppError.notFound('photo');
      response.setHeader('Content-Type', photo.contentType);
      response.setHeader('Content-Disposition', 'inline');
      // Helmet's default (`same-origin`) makes the browser refuse to show this image on the
      // frontend, which runs on another origin. Safe here: the route needs the owner's session.
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      response.setHeader('Cache-Control', 'private, max-age=300');
      response.send(Buffer.from(photo.body));
      return undefined;
    },
  );
}

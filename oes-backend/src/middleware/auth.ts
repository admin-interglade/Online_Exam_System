import type { RequestHandler } from 'express';

import { AppError } from '../common/errors/app-error.js';
import {
  type AccessRequirement,
  meetsRequirement,
  type Principal,
} from '../common/security/principal.js';
import type { RequestLike } from '../common/security/session.js';
import { getRequestContext } from '../observability/request-context.js';

/**
 * Route guards. Deny by default: a route is public only if it omits these on purpose, and
 * the reason should be written next to the route.
 *
 *   api.get('/things', { preHandler: requireAuth }, handler)
 *   api.post('/things', { preHandler: requireAccess({ allPermissions: ['things:create'] }) }, handler)
 *
 * Guards answer "may this caller use this endpoint?". Services must still enforce tenant
 * isolation (`assertWithinTenant`) and ownership on each resource they load.
 */
export async function authenticate(request: RequestLike): Promise<Principal> {
  if (request.principal) return request.principal;
  const principal = await request.deps.sessionResolver.resolve(request);
  if (!principal || principal.expiresAt.getTime() <= Date.now()) throw AppError.unauthenticated();
  request.principal = principal;
  const context = getRequestContext();
  if (context) context.principal = principal;
  return principal;
}

export const requireAuth: RequestHandler = async (request, _response, next) => {
  await authenticate(request);
  next();
};

export function requireAccess(requirement: AccessRequirement): RequestHandler {
  return async (request, _response, next) => {
    const principal = await authenticate(request);
    if (!meetsRequirement(principal, requirement)) {
      request.log.warn({ userId: principal.userId, requirement }, 'access denied');
      throw AppError.forbidden();
    }
    next();
  };
}

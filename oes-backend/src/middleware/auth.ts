import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';

import { AppError } from '../common/errors/app-error.js';
import {
  type AccessRequirement,
  meetsRequirement,
  type Principal,
} from '../common/security/principal.js';
import { getRequestContext } from '../observability/request-context.js';

/**
 * Route guards. Deny by default: a route is public only if it omits these on purpose, and
 * the reason should be written next to the route.
 *
 *   app.get('/things', { preHandler: requireAuth }, handler)
 *   app.post('/things', { preHandler: requireAccess({ allPermissions: ['things:create'] }) }, handler)
 *
 * Guards answer "may this caller use this endpoint?". Services must still enforce tenant
 * isolation (`assertWithinTenant`) and ownership on each resource they load.
 */
export async function authenticate(request: FastifyRequest): Promise<Principal> {
  if (request.principal) return request.principal;
  const principal = await request.server.deps.sessionResolver.resolve(request);
  if (!principal || principal.expiresAt.getTime() <= Date.now()) throw AppError.unauthenticated();
  request.principal = principal;
  const context = getRequestContext();
  if (context) context.principal = principal;
  return principal;
}

export const requireAuth: preHandlerAsyncHookHandler = async (request) => {
  await authenticate(request);
};

export function requireAccess(requirement: AccessRequirement): preHandlerAsyncHookHandler {
  return async (request) => {
    const principal = await authenticate(request);
    if (!meetsRequirement(principal, requirement)) {
      request.log.warn({ userId: principal.userId, requirement }, 'access denied');
      throw AppError.forbidden();
    }
  };
}

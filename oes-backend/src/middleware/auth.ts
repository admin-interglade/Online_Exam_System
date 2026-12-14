import type { RequestHandler } from 'express';

import { AppError } from '../common/errors/app-error.js';
import {
  type AccessRequirement,
  meetsRequirement,
  type Principal,
} from '../common/security/principal.js';
import type { RequestLike } from '../common/security/session.js';
import { isWithinTenant, requireTenant, type TenantRef } from '../common/security/tenant.js';
import { logEvent } from '../observability/logger.js';
import { M } from '../observability/metric-names.js';
import { getMetrics } from '../observability/metrics.js';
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
  if (!principal || principal.expiresAt.getTime() <= Date.now()) {
    getMetrics().increment(M.authFailure, { reason: 'session_invalid' });
    // Token/session validation failure (never the token itself).
    logEvent(
      'auth.session.invalid',
      'Session could not be validated',
      {
        errorCode: principal ? 'SESSION_EXPIRED' : 'NO_VALID_SESSION',
      },
      'warn',
    );
    throw AppError.unauthenticated();
  }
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
      const missing = [
        ...(requirement.allPermissions ?? []).filter((p) => !principal.permissions.includes(p)),
        ...(requirement.anyRole && !requirement.anyRole.some((r) => principal.roles.includes(r))
          ? [`role:${requirement.anyRole.join('|')}`]
          : []),
      ];
      throw AppError.forbidden(undefined, `missing-permission ${missing.join(',')}`);
    }
    next();
  };
}

/**
 * Resolves the principal when a valid session exists and continues as a Visitor otherwise.
 * For public routes that show more to signed-in users. Never use it to protect a route.
 */
export const optionalAuth: RequestHandler = async (request, _response, next) => {
  try {
    await authenticate(request);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'UNAUTHENTICATED') throw error;
  }
  next();
};

/**
 * Organization/school access guard for routes that address a tenant-owned resource in the
 * path (e.g. `/schools/:schoolId/...`). `resolve` returns the resource's tenant, or `null`
 * when it does not exist. The caller must have a tenant scope, and the resource must be inside
 * it; otherwise 403 (unknown ids also get 403, so other tenants' ids cannot be probed). For
 * school and student ids, prefer `requireScope` from the auth module.
 *
 *   api.get('/schools/:schoolId/students', {
 *     preHandler: [requireAccess({ allPermissions: ['students:read'] }),
 *                  requireTenantAccess((req) => schools.tenantOf(req.params.schoolId))],
 *   }, handler)
 */
export function requireTenantAccess(
  resolve: (request: RequestLike & { params: Record<string, string> }) => Promise<TenantRef | null>,
): RequestHandler {
  return async (request, _response, next) => {
    const principal = await authenticate(request);
    const actor = requireTenant(principal);
    const resource = await resolve(request as RequestLike & { params: Record<string, string> });
    // Unknown and out-of-scope look the same (403), so other tenants' ids cannot be probed.
    if (!resource || !isWithinTenant(actor, resource)) {
      throw AppError.forbidden(undefined, 'resource-out-of-scope');
    }
    next();
  };
}

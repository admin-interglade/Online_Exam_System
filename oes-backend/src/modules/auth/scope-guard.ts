import type { Request, RequestHandler } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { DbExecutor } from '../../database/transaction.js';
import { authenticate } from '../../middleware/auth.js';
import { SchoolsService } from '../schools/index.js';

import { primaryRole } from './access.js';
import { DATA_SCOPE_BY_ROLE } from './permission-matrix.js';

/**
 * Data-scope guard (OES-1 RBAC story): validates a client-supplied `schoolId` / `studentId`
 * against what the signed-in user may reach, before any controller or query runs.
 *
 *   api.get('/students/:studentId/results', {
 *     preHandler: [
 *       requireAccess({ allPermissions: ['results:read'] }),
 *       requireScope({ studentId: { in: 'params', name: 'studentId' } }),
 *     ],
 *   }, handler)
 *
 * | Role                             | schoolId                      | studentId                          |
 * | -------------------------------- | ----------------------------- | ---------------------------------- |
 * | ORGANIZATION_ADMIN, PORTAL_ADMIN | a school of their organization | a student of their organization   |
 * | SCHOOL_ADMIN                     | only their own school          | only a student of their school    |
 * | STUDENT                          | never                          | only themselves                   |
 *
 * Anything else answers 403 (recorded as `auth.access.denied`), and an unknown id answers 403
 * too, so ids outside the caller's scope cannot be probed. Ids the caller does not supply are
 * not checked here: services take the scope from the principal (`requireTenant`, `userId`),
 * never from the request.
 */
export interface ScopeSource {
  readonly in: 'params' | 'query' | 'body';
  readonly name: string;
}

export interface ScopeRequirement {
  readonly schoolId?: ScopeSource;
  readonly studentId?: ScopeSource;
}

export type DataScope =
  | { readonly kind: 'organization'; readonly organizationId: string }
  | { readonly kind: 'school'; readonly organizationId: string; readonly schoolId: string }
  | { readonly kind: 'self'; readonly userId: string };

/** The data the principal may reach, from its highest-precedence role. `null` = nothing. */
export function dataScopeOf(principal: Principal): DataScope | null {
  const role = primaryRole(principal.roles);
  if (!role) return null;
  const scope = DATA_SCOPE_BY_ROLE[role];
  if (scope === 'self') return { kind: 'self', userId: principal.userId };
  const tenant = principal.tenant;
  if (!tenant) return null;
  if (scope === 'school') {
    return tenant.schoolId
      ? { kind: 'school', organizationId: tenant.organizationId, schoolId: tenant.schoolId }
      : null;
  }
  return { kind: 'organization', organizationId: tenant.organizationId };
}

function readId(request: Request, source: ScopeSource): string | undefined {
  const container = request[source.in] as Record<string, unknown> | undefined;
  const value = container?.[source.name];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

const deny = (reason: string) => AppError.forbidden(undefined, reason);

async function checkSchool(db: DbExecutor, scope: DataScope, schoolId: string): Promise<void> {
  if (scope.kind === 'self') throw deny('school-out-of-scope');
  if (scope.kind === 'school') {
    if (scope.schoolId !== schoolId) throw deny('school-out-of-scope');
    return;
  }
  const owner = await new SchoolsService(db).tenantOf(schoolId);
  if (owner?.organizationId !== scope.organizationId) throw deny('school-out-of-scope');
}

async function checkStudent(db: DbExecutor, scope: DataScope, studentId: string): Promise<void> {
  if (scope.kind === 'self') {
    if (scope.userId !== studentId) throw deny('student-out-of-scope');
    return;
  }
  const student = await db
    .selectFrom('student_profiles')
    .select(['organization_id', 'school_id'])
    .where('user_id', '=', studentId)
    .executeTakeFirst();
  const allowed =
    student !== undefined &&
    student.organization_id === scope.organizationId &&
    (scope.kind === 'organization' || student.school_id === scope.schoolId);
  if (!allowed) throw deny('student-out-of-scope');
}

/** Validates the request's school/student ids against the caller's data scope. */
export function requireScope(requirement: ScopeRequirement): RequestHandler {
  return async (request, _response, next) => {
    const principal = await authenticate(request);
    const scope = dataScopeOf(principal);
    if (!scope) throw deny('no-data-scope');
    const { db } = request.deps;
    const schoolId = requirement.schoolId && readId(request, requirement.schoolId);
    const studentId = requirement.studentId && readId(request, requirement.studentId);
    if (schoolId !== undefined) await checkSchool(db, scope, schoolId);
    if (studentId !== undefined) await checkStudent(db, scope, studentId);
    next();
  };
}

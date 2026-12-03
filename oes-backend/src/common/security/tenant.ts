import { AppError } from '../errors/app-error.js';

/**
 * Tenancy model: one central organization owns many schools. Tenant-owned rows carry
 * `organization_id` and, when school-scoped, `school_id`.
 *
 * - A principal with only `organizationId` acts at organization level, across its schools.
 * - A principal with `schoolId` is confined to that school.
 *
 * Which roles act at which level is a business decision made by the identity module. This
 * file only enforces the boundary.
 */
export interface TenantRef {
  readonly organizationId: string;
  readonly schoolId?: string | null;
}

/** True when `actor` may act on data owned by `resource`. */
export function isWithinTenant(actor: TenantRef, resource: TenantRef): boolean {
  if (actor.organizationId !== resource.organizationId) return false;
  if (actor.schoolId == null) return true;
  return actor.schoolId === resource.schoolId;
}

/**
 * Throws NOT_FOUND (not FORBIDDEN) for cross-tenant access, so callers cannot probe
 * whether another tenant's resource exists.
 */
export function assertWithinTenant(actor: TenantRef, resource: TenantRef, resourceName?: string) {
  if (!isWithinTenant(actor, resource)) throw AppError.notFound(resourceName);
}

/** The caller's tenant. Throws FORBIDDEN for platform-level principals on tenant-owned data. */
export function requireTenant(principal: { readonly tenant: TenantRef | null }): TenantRef {
  if (!principal.tenant) throw AppError.forbidden(undefined, 'no-tenant-scope');
  return principal.tenant;
}

/**
 * Permissions of the fee configuration and coupon routes. Both already exist (configuration
 * service, migration 202612030003) and are granted to Portal and Organization Admins: no new
 * grant.
 */
export const FeeConfigurationPermissions = {
  READ: 'configuration:read',
  MANAGE: 'configuration:manage',
} as const;

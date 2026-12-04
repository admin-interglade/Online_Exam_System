import { type AccessRequirement } from '@/types/auth';

export const FEE_CONFIGURATION_PATHS = {
  fees: '/app/payments/fees',
  coupons: '/app/payments/coupons',
} as const;

/**
 * Backend matrix: `configuration:read` / `configuration:manage` (Organization Admin and Portal
 * Admin). Usability only: the backend authorizes every fee and coupon call itself.
 */
export const FEE_CONFIGURATION_VIEW: AccessRequirement = {
  allPermissions: ['configuration:read'],
};

export const FEE_CONFIGURATION_MANAGE: AccessRequirement = {
  allPermissions: ['configuration:read', 'configuration:manage'],
};

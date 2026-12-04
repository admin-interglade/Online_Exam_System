import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/** Reconciliation paths (Organization Admin). `:runId` patterns are for route definitions. */
export const RECONCILIATION_PATHS = {
  dashboard: '/app/payments/reconciliation',
  runPattern: '/app/payments/reconciliation/:runId',
  run: (runId: string) => `/app/payments/reconciliation/${encodeURIComponent(runId)}`,
} as const;

/**
 * The backend matrix has no reconciliation permission yet, so the pages need the Organization
 * Admin role plus `payments:read` (requested: a dedicated `payments:reconcile`, see
 * docs/api-contracts/payment-reconciliation.md). Usability only: the backend authorizes every
 * reconciliation API call itself.
 */
export const RECONCILIATION_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['payments:read'],
};

/** Who sees Run Reconciliation. Same as viewing until the backend adds a specific permission. */
export const RUN_RECONCILIATION_ACCESS: AccessRequirement = RECONCILIATION_ACCESS;

import { ROLES } from '@/constants/roles';
import { type AccessRequirement } from '@/types/auth';

/** Reconciliation paths (Organization Admin). `:runId` patterns are for route definitions. */
export const RECONCILIATION_PATHS = {
  dashboard: '/app/payments/reconciliation',
  runPattern: '/app/payments/reconciliation/:runId',
  run: (runId: string) => `/app/payments/reconciliation/${encodeURIComponent(runId)}`,
} as const;

/**
 * `payments:reconcile` (Organization Admin only in the backend matrix), which the backend
 * enforces on `/admin/payments/reconciliation*`. Usability only: the backend authorizes every
 * reconciliation API call itself.
 */
export const RECONCILIATION_ACCESS: AccessRequirement = {
  anyRole: [ROLES.ORGANIZATION_ADMIN],
  allPermissions: ['payments:reconcile'],
};

/** Who sees Run Reconciliation: the same permission guards every reconciliation API. */
export const RUN_RECONCILIATION_ACCESS: AccessRequirement = RECONCILIATION_ACCESS;

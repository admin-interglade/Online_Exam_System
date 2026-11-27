import { type ReactNode } from 'react';

import { useAccess } from '@/hooks/use-access';
import { type AccessRequirement } from '@/types/auth';

export interface CanProps extends AccessRequirement {
  children: ReactNode;
  /** Rendered when access is denied; nothing by default. */
  fallback?: ReactNode;
}

/**
 * Conditionally renders UI based on the central access rules, so components never
 * hard-code role checks. Hiding a control is not security — the API must also refuse.
 *
 * @example <Can allPermissions={[EXAM_PERMISSIONS.PUBLISH]}><Button>Publish</Button></Can>
 */
export function Can({ anyRole, allPermissions, children, fallback = null }: CanProps) {
  const can = useAccess();
  return can({ anyRole, allPermissions }) ? children : fallback;
}

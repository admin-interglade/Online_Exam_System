import { useCallback } from 'react';

import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';
import { type AccessRequirement } from '@/types/auth';
import { hasAccess } from '@/utils/access-control';

/**
 * Returns a checker bound to the current user.
 * @example const can = useAccess(); if (can({ allPermissions: [EXAM_PERMISSIONS.CREATE] })) …
 */
export function useAccess(): (requirement?: AccessRequirement) => boolean {
  const user = useAppSelector(selectCurrentUser);
  return useCallback((requirement) => hasAccess(user, requirement), [user]);
}

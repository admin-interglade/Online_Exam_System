import { useCallback } from 'react';

import { ROLES } from '@/constants/roles';
import { useAccess } from '@/hooks/use-access';
import { type AccessRequirement } from '@/types/auth';

/**
 * Drill-down from School Admin dashboard widgets to detail pages, carrying the dashboard's
 * filters (`from`/`to`, `grade`, `categoryId`, `examLevelId`, `examId`; backend codes and ids).
 *
 * NONE OF THESE PAGES EXIST FOR SCHOOL ADMINS YET. The central student list (`/app/students`)
 * is for organization-level admins and its backend refuses school-scoped principals (ADR 0010);
 * school-scoped student, payment, exam, result and bulk-upload pages arrive with their own
 * tickets. Until then each path is `null` and the widgets show plain, non-clickable figures.
 * When a page ships, set its `path` (and its access rule): every link lights up with its filters.
 *
 * A link is shown only when the user also meets `access` (usability only). Destination pages
 * must authorize every request on the backend themselves; a link is never access.
 */
export interface SchoolDrillDownFilters {
  students: {
    grade?: string;
    categoryId?: string;
    categoryStatus?: 'PENDING_REVIEW';
    accountStatus?: string;
  };
  payments: {
    from?: string;
    to?: string;
    group?: string;
    status?: string;
    grade?: string;
    categoryId?: string;
  };
  examDetails: { id: string };
  examResults: { id: string; grade?: string };
  bulkUploads: Record<string, never>;
}

export type SchoolDrillDownTarget = keyof SchoolDrillDownFilters;

interface Destination {
  /** Path with an optional `:id`; `null` = page not built yet. */
  path: string | null;
  access: AccessRequirement;
}

const SCHOOL_ADMIN = [ROLES.SCHOOL_ADMIN];

export const SCHOOL_DRILL_DOWN_DESTINATIONS: Readonly<Record<SchoolDrillDownTarget, Destination>> =
  {
    students: { path: null, access: { anyRole: SCHOOL_ADMIN, allPermissions: ['students:read'] } },
    payments: { path: null, access: { anyRole: SCHOOL_ADMIN, allPermissions: ['payments:read'] } },
    examDetails: { path: null, access: { anyRole: SCHOOL_ADMIN, allPermissions: ['exams:read'] } },
    examResults: {
      path: null,
      access: { anyRole: SCHOOL_ADMIN, allPermissions: ['results:read'] },
    },
    bulkUploads: {
      path: null,
      access: { anyRole: SCHOOL_ADMIN, allPermissions: ['students:manage'] },
    },
  };

/** `path?filters` with empty values dropped and `:id` filled in, or `null` without a path. */
export function buildSchoolDrillDown(
  path: string | null,
  filters: Readonly<Record<string, string | undefined>>,
): string | null {
  if (!path) return null;
  const params = new URLSearchParams();
  let resolved = path;
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === '') continue;
    if (key === 'id' && resolved.includes(':id')) {
      resolved = resolved.replace(':id', encodeURIComponent(value));
    } else {
      params.set(key, value);
    }
  }
  const query = params.toString();
  return query ? `${resolved}?${query}` : resolved;
}

/** Returns a link builder that yields `null` for missing pages and for pages the user may not open. */
export function useSchoolDrillDown(
  destinations: Readonly<
    Record<SchoolDrillDownTarget, Destination>
  > = SCHOOL_DRILL_DOWN_DESTINATIONS,
) {
  const can = useAccess();
  return useCallback(
    <T extends SchoolDrillDownTarget>(target: T, filters: SchoolDrillDownFilters[T]) => {
      const destination = destinations[target];
      if (!destination.path || !can(destination.access)) return null;
      return buildSchoolDrillDown(destination.path, filters);
    },
    [can, destinations],
  );
}

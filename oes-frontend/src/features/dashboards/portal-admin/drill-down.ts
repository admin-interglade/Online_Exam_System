/**
 * Drill-down from Portal Admin dashboard widgets to filtered record lists.
 *
 * The filter contract each destination receives is defined here and is the same names the
 * dashboard API uses (`from`/`to` days, backend status codes, ids). The school and student lists
 * exist. The other destination pages DO NOT EXIST YET (registrations, payments, exams, proctoring
 * review, bulk uploads and alerts arrive with their own tickets), so their paths are `null` and
 * those widgets render plain, non-clickable numbers. When a listing page ships, set its path
 * here: every widget link lights up, already carrying its filters. Those pages must authorize on the backend themselves; a
 * link is never access.
 */
export interface DrillDownFilters {
  schools: { status?: 'ACTIVE' | 'DEACTIVATED' };
  students: {
    schoolId?: string;
    categoryId?: string;
    categoryStatus?: 'PENDING_REVIEW';
    accountStatus?: string;
    unlistedSchool?: 'true';
  };
  registrations: { type: 'student' | 'exam'; from: string; to: string; status?: string };
  payments: { from: string; to: string; group?: string; status?: string };
  exams: { phase: 'live' | 'upcoming' };
  examDetails: { id: string };
  proctoringReview: { reviewStatus: 'PENDING'; flagged: 'true' };
  bulkUploads: Record<string, never>;
  systemAlerts: Record<string, never>;
}

export type DrillDownTarget = keyof DrillDownFilters;

/** Path per destination; `:id` is replaced by the `id` filter. `null` = page not built yet. */
export type DrillDownDestinations = Readonly<Record<DrillDownTarget, string | null>>;

export const DRILL_DOWN_DESTINATIONS: DrillDownDestinations = {
  // School list (school management, oes-backend ADR 0008); reads `status` from the URL.
  schools: '/app/schools',
  // Student list (student management, oes-backend ADR 0010); reads these filter names.
  students: '/app/students',
  registrations: null,
  payments: null,
  exams: null,
  examDetails: null,
  proctoringReview: null,
  bulkUploads: null,
  systemAlerts: null,
};

/** Builds `path?filters` (empty values dropped), or `null` while the destination is missing. */
export function buildDrillDown<T extends DrillDownTarget>(
  destinations: DrillDownDestinations,
  target: T,
  filters: DrillDownFilters[T],
): string | null {
  const template = destinations[target];
  if (!template) return null;
  const entries = Object.entries(filters as Record<string, string | undefined>);
  const id = entries.find(([key]) => key === 'id')?.[1];
  const path =
    template.includes(':id') && id ? template.replace(':id', encodeURIComponent(id)) : template;
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value !== undefined && value !== '' && !(key === 'id' && template.includes(':id'))) {
      params.set(key, value);
    }
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function drillDown<T extends DrillDownTarget>(target: T, filters: DrillDownFilters[T]) {
  return buildDrillDown(DRILL_DOWN_DESTINATIONS, target, filters);
}

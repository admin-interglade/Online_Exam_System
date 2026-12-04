/** Revenue dashboard (Organization Admin). Filters and table state are query parameters. */
export const ORGANIZATION_REVENUE_PATH = '/app/organization-admin/revenue';

/**
 * A school's dashboard in the Organization Admin dashboard (built by that feature). The period
 * is carried so the school view opens on the same days.
 */
export function schoolDrillDownPath(schoolId: string, range: { from: string; to: string }): string {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  return `/app/organization-admin/schools/${encodeURIComponent(schoolId)}?${query.toString()}`;
}

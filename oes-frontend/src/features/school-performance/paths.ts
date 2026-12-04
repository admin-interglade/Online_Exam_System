/** School Performance Comparison (Organization Admin). Filters and view are query parameters. */
export const SCHOOL_PERFORMANCE_PATH = '/app/organization-admin/school-performance';
export const SCHOOL_PERFORMANCE_DETAIL_PATTERN = `${SCHOOL_PERFORMANCE_PATH}/schools/:schoolId`;

/** Reports shared with the signed-in School Admin's school. */
export const SHARED_REPORTS_PATH = '/app/school/shared-reports';
export const SHARED_REPORT_DETAIL_PATTERN = `${SHARED_REPORTS_PATH}/:shareId`;

/** A school's detail, carrying the current query (filters) so they are kept both ways. */
export function schoolPerformanceDetailPath(schoolId: string, search = ''): string {
  return `${SCHOOL_PERFORMANCE_PATH}/schools/${encodeURIComponent(schoolId)}${search}`;
}

export function sharedReportPath(shareId: string): string {
  return `${SHARED_REPORTS_PATH}/${encodeURIComponent(shareId)}`;
}

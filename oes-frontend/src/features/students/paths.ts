/** Student management paths (Portal Admin). */
export const STUDENT_PATHS = {
  list: '/app/students',
  merge: '/app/students/merge',
  changeRequests: '/app/students/change-requests',
  detailPattern: '/app/students/:studentId',
  editPattern: '/app/students/:studentId/edit',
  detail: (id: string) => `/app/students/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/students/${encodeURIComponent(id)}/edit`,
  mergeFrom: (sourceId: string) => `/app/students/merge?source=${encodeURIComponent(sourceId)}`,
} as const;

/** Location state that carries the list's filters to a student page and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${STUDENT_PATHS.list}${search}`
    : STUDENT_PATHS.list;
}

/** School management paths (Portal Admin). `:schoolId` patterns are for route definitions. */
export const SCHOOL_PATHS = {
  list: '/app/schools',
  create: '/app/schools/new',
  detailPattern: '/app/schools/:schoolId',
  editPattern: '/app/schools/:schoolId/edit',
  detail: (id: string) => `/app/schools/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/schools/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's search and filters to a school page and back. */
export interface SchoolListReturnState {
  listSearch?: string;
}

/** The list URL to go back to, keeping the search and filters the admin came from. */
export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as SchoolListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${SCHOOL_PATHS.list}${search}`
    : SCHOOL_PATHS.list;
}

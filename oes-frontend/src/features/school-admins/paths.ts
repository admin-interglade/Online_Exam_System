/** School Admin management paths (Portal Admin). */
export const SCHOOL_ADMIN_PATHS = {
  list: '/app/school-admins',
  create: '/app/school-admins/new',
  detailPattern: '/app/school-admins/:accountId',
  editPattern: '/app/school-admins/:accountId/edit',
  detail: (id: string) => `/app/school-admins/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/school-admins/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's search and filters to an account page and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${SCHOOL_ADMIN_PATHS.list}${search}`
    : SCHOOL_ADMIN_PATHS.list;
}

/** Administrator account management paths (Organization Admin). */
export const ADMIN_USER_PATHS = {
  list: '/app/organization-admin/admin-users',
  create: '/app/organization-admin/admin-users/new',
  detailPattern: '/app/organization-admin/admin-users/:accountId',
  editPattern: '/app/organization-admin/admin-users/:accountId/edit',
  detail: (id: string) => `/app/organization-admin/admin-users/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/organization-admin/admin-users/${encodeURIComponent(id)}/edit`,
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
    ? `${ADMIN_USER_PATHS.list}${search}`
    : ADMIN_USER_PATHS.list;
}

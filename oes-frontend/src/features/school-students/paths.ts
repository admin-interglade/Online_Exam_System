/** School student management (School Admin). The list's filters are query parameters. */
export const SCHOOL_STUDENT_PATHS = {
  list: '/app/school/students',
  register: '/app/school/students/new',
  detailPattern: '/app/school/students/:studentId',
  editPattern: '/app/school/students/:studentId/edit',
  detail: (id: string) => `/app/school/students/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/school/students/${encodeURIComponent(id)}/edit`,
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
    ? `${SCHOOL_STUDENT_PATHS.list}${search}`
    : SCHOOL_STUDENT_PATHS.list;
}

/** Study materials for the signed-in student. Inside the signed-in app shell. */
export const STUDENT_STUDY_MATERIAL_PATHS = {
  list: '/app/student/study-materials',
  detailPattern: '/app/student/study-materials/:materialId',
  detail: (id: string) => `/app/student/study-materials/${encodeURIComponent(id)}`,
} as const;

/** Location state that carries the list's filters to a material and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${STUDENT_STUDY_MATERIAL_PATHS.list}${search}`
    : STUDENT_STUDY_MATERIAL_PATHS.list;
}

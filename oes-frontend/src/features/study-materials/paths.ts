/** Study material library paths (Portal Admin). */
export const STUDY_MATERIAL_PATHS = {
  list: '/app/study-materials',
  create: '/app/study-materials/new',
  detailPattern: '/app/study-materials/:materialId',
  detail: (id: string) => `/app/study-materials/${encodeURIComponent(id)}`,
  editPattern: '/app/study-materials/:materialId/edit',
  edit: (id: string) => `/app/study-materials/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's filters and page to a material and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${STUDY_MATERIAL_PATHS.list}${search}`
    : STUDY_MATERIAL_PATHS.list;
}

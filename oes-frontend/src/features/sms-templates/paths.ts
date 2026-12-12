/** SMS template management paths (Portal Admin). */
export const SMS_TEMPLATE_PATHS = {
  list: '/app/sms-templates',
  create: '/app/sms-templates/new',
  detailPattern: '/app/sms-templates/:templateId',
  editPattern: '/app/sms-templates/:templateId/edit',
  detail: (id: string) => `/app/sms-templates/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/sms-templates/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's search and filters to a template page and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${SMS_TEMPLATE_PATHS.list}${search}`
    : SMS_TEMPLATE_PATHS.list;
}

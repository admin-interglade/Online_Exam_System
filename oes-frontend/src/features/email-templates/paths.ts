/** Email template management paths (Portal Admin). */
export const EMAIL_TEMPLATE_PATHS = {
  list: '/app/email-templates',
  create: '/app/email-templates/new',
  detailPattern: '/app/email-templates/:templateId',
  editPattern: '/app/email-templates/:templateId/edit',
  detail: (id: string) => `/app/email-templates/${encodeURIComponent(id)}`,
  edit: (id: string) => `/app/email-templates/${encodeURIComponent(id)}/edit`,
  /** The template page, opened at its version history. */
  versions: (id: string) => `/app/email-templates/${encodeURIComponent(id)}#${VERSIONS_ANCHOR}`,
} as const;

export const VERSIONS_ANCHOR = 'versions';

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
    ? `${EMAIL_TEMPLATE_PATHS.list}${search}`
    : EMAIL_TEMPLATE_PATHS.list;
}

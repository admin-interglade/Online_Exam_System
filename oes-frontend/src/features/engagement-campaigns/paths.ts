import { ROUTES } from '@/app/routes/paths';

/** Concrete campaign paths, built from the ROUTES constants. Ids are encoded. */
export const CAMPAIGN_PATHS = {
  list: ROUTES.ENGAGEMENT_CAMPAIGNS,
  create: ROUTES.ENGAGEMENT_CAMPAIGN_NEW,
  detail: (id: string) => `${ROUTES.ENGAGEMENT_CAMPAIGNS}/${encodeURIComponent(id)}`,
  edit: (id: string) => `${ROUTES.ENGAGEMENT_CAMPAIGNS}/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's search and filters to a campaign and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${ROUTES.ENGAGEMENT_CAMPAIGNS}${search}`
    : ROUTES.ENGAGEMENT_CAMPAIGNS;
}

/** Broadcast announcement and exam reminder paths (Portal Admin). */
export const BROADCAST_PATHS = {
  list: '/app/broadcasts',
  create: '/app/broadcasts/new',
  reminders: '/app/broadcasts/exam-reminders',
  detailPattern: '/app/broadcasts/:broadcastId',
  detail: (id: string) => `/app/broadcasts/${encodeURIComponent(id)}`,
  editPattern: '/app/broadcasts/:broadcastId/edit',
  edit: (id: string) => `/app/broadcasts/${encodeURIComponent(id)}/edit`,
} as const;

/** Location state that carries the list's filters and page to a broadcast and back. */
export interface ListReturnState {
  listSearch?: string;
}

export function listPathFrom(state: unknown): string {
  const search =
    typeof state === 'object' && state !== null && 'listSearch' in state
      ? (state as ListReturnState).listSearch
      : undefined;
  return typeof search === 'string' && search.startsWith('?')
    ? `${BROADCAST_PATHS.list}${search}`
    : BROADCAST_PATHS.list;
}

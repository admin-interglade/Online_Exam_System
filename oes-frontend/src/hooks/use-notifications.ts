import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import {
  NOTIFICATION_QUERY_KEYS,
  notificationsService,
} from '@/services/notifications/notifications-service';
import { type NotificationFilters, type NotificationPage } from '@/types/notifications';

/** The bell renders nothing wrong on failure, and the centre shows its own errors. */
const INLINE_ERRORS_META = { suppressErrorNotification: true } as const;
/** New notifications appear without a reload; cheap single-number request. */
const UNREAD_POLL_MS = 60_000;

/** Unread count for the bell, straight from the backend. */
export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.unreadCount(),
    queryFn: ({ signal }) => notificationsService.fetchUnreadCount(signal),
    refetchInterval: UNREAD_POLL_MS,
    refetchOnWindowFocus: true,
    meta: INLINE_ERRORS_META,
  });
}

/**
 * Notification history for the current filters, page by page (Load more). Each filter set has its
 * own cache entry, so filters are kept while paging. Only fetched while the centre is open.
 */
export function useNotificationPages(filters: NotificationFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: NOTIFICATION_QUERY_KEYS.list(filters),
    queryFn: ({ pageParam, signal }) => notificationsService.fetchPage(filters, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last: NotificationPage) =>
      last.page < last.totalPages ? last.page + 1 : undefined,
    enabled,
    staleTime: 0,
    meta: INLINE_ERRORS_META,
  });
}

type ListCache = InfiniteData<NotificationPage, number>;

/** Applies a confirmed read change to every cached list and sets the server's unread count. */
function useApplyRead() {
  const queryClient = useQueryClient();
  return (unreadCount: number, isAffected: (id: string) => boolean) => {
    queryClient.setQueryData(NOTIFICATION_QUERY_KEYS.unreadCount(), unreadCount);
    queryClient.setQueriesData<ListCache>(
      { queryKey: [...NOTIFICATION_QUERY_KEYS.all, 'list'] },
      (cache) =>
        cache && {
          ...cache,
          pages: cache.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (isAffected(item.id) ? { ...item, read: true } : item)),
          })),
        },
    );
    // "Unread only" lists are now out of date; refetch them next time they are shown.
    void queryClient.invalidateQueries({
      queryKey: [...NOTIFICATION_QUERY_KEYS.all, 'list'],
      refetchType: 'none',
    });
  };
}

/** Marks one notification read. The UI changes only after the backend confirms. */
export function useMarkNotificationRead() {
  const apply = useApplyRead();
  return useMutation({
    mutationFn: (id: string) => notificationsService.markRead(id),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSuccess: ({ unreadCount }, id) => {
      apply(unreadCount, (itemId) => itemId === id);
    },
  });
}

export function useMarkAllNotificationsRead() {
  const apply = useApplyRead();
  return useMutation({
    mutationFn: () => notificationsService.markAllRead(),
    retry: false,
    meta: INLINE_ERRORS_META,
    onSuccess: ({ unreadCount }) => {
      apply(unreadCount, () => true);
    },
  });
}

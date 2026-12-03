import { useCallback, useMemo, useState } from 'react';
import { matchRoutes, useNavigate } from 'react-router';
import { BellOff, CheckCheck } from 'lucide-react';

import { routes } from '@/app/routes/router';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationPages,
} from '@/hooks/use-notifications';
import { type NotificationFilters } from '@/types/notifications';

import {
  ALL_CATEGORIES,
  CATEGORY_OPTIONS,
  readErrorMessage,
  safeNotificationLink,
  toCategory,
  uniqueById,
} from '../notification-model';
import { NotificationItem } from './NotificationItem';

import styles from '../Notifications.module.css';

/** True when `pathname` matches a registered route other than the catch-all "not found". */
function isKnownPath(pathname: string): boolean {
  const matches = matchRoutes(routes, pathname);
  const last = matches?.at(-1);
  return last !== undefined && last.route.path !== '*';
}

export interface NotificationCenterProps {
  unreadCount: number | undefined;
  onNavigate: () => void;
}

/** Filterable, paged notification history with mark-read actions. Lives in the bell's drawer. */
export function NotificationCenter({ unreadCount, onNavigate }: NotificationCenterProps) {
  const navigate = useNavigate();
  const can = useAccess();
  // Backend guard for mark-read routes: `notifications:update`.
  const canMarkRead = can({ allPermissions: ['notifications:update'] });
  const [filters, setFilters] = useState<NotificationFilters>({
    category: null,
    unreadOnly: false,
  });
  const list = useNotificationPages(filters, true);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const items = useMemo(
    () => uniqueById(list.data?.pages.flatMap((page) => page.items) ?? []),
    [list.data],
  );
  const filtered = filters.category !== null || filters.unreadOnly;
  const readError = markRead.error ?? markAll.error;

  const open = useCallback(
    (id: string, read: boolean, href: string) => {
      if (!read && canMarkRead) markRead.mutate(id);
      onNavigate();
      void navigate(href);
    },
    [canMarkRead, markRead, navigate, onNavigate],
  );

  return (
    <div className={styles.center}>
      <div className={styles.filters}>
        <Select
          label="Category"
          options={CATEGORY_OPTIONS}
          value={filters.category ?? ALL_CATEGORIES}
          onChange={(value) => {
            setFilters((current) => ({ ...current, category: toCategory(value) }));
          }}
        />
        <Checkbox
          label="Unread only"
          checked={filters.unreadOnly}
          onChange={(event) => {
            setFilters((current) => ({ ...current, unreadOnly: event.target.checked }));
          }}
        />
      </div>
      <div className={styles.toolbar}>
        <p className={styles.meta} aria-live="polite">
          {unreadCount === undefined
            ? ''
            : unreadCount === 0
              ? 'No unread notifications'
              : `${String(unreadCount)} unread`}
        </p>
        {canMarkRead && (
          <Button
            size="sm"
            variant="tertiary"
            leadingIcon={<CheckCheck aria-hidden="true" />}
            loading={markAll.isPending}
            disabled={!unreadCount || markAll.isPending}
            onClick={() => {
              markRead.reset();
              markAll.mutate();
            }}
          >
            Mark all as read
          </Button>
        )}
      </div>
      {readError && <Alert status="error">{readErrorMessage(readError)}</Alert>}

      {list.isPending ? (
        <div className={styles.loading} aria-busy="true" aria-label="Loading notifications">
          <Skeleton height="var(--size-control-lg)" />
          <Skeleton height="var(--size-control-lg)" />
          <Skeleton height="var(--size-control-lg)" />
        </div>
      ) : list.isError && items.length === 0 && !list.isFetchNextPageError ? (
        <ErrorState
          title="We couldn't load your notifications"
          message={list.error.userMessage}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={BellOff}
          title={filtered ? 'No matching notifications' : 'No notifications yet'}
          description={
            filtered
              ? 'Nothing matches these filters. Try another category or show all notifications.'
              : 'Payment, exam, result and study material updates will appear here.'
          }
        />
      ) : (
        <>
          <ul className={styles.list} aria-label="Notifications">
            {items.map((item) => (
              <NotificationItem
                key={item.id}
                notification={item}
                href={safeNotificationLink(item.link, isKnownPath)}
                busy={markRead.isPending && markRead.variables === item.id}
                canMarkRead={canMarkRead}
                onMarkRead={() => {
                  markAll.reset();
                  if (!markRead.isPending) markRead.mutate(item.id);
                }}
                onOpen={(href) => {
                  open(item.id, item.read, href);
                }}
              />
            ))}
          </ul>
          {list.hasNextPage && (
            <Button
              variant="secondary"
              fullWidth
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Load more
            </Button>
          )}
          {list.isFetchNextPageError && (
            <Alert status="error">We couldn't load more notifications. Please try again.</Alert>
          )}
        </>
      )}
    </div>
  );
}

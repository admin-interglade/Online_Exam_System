import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, BellOff, Check } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useEngagementNotifications, useOpenEngagementNotification } from '@/hooks/use-engagement';
import { useNotify } from '@/hooks/use-notify';
import {
  rememberEngagementContext,
  reportNotificationDisplayed,
} from '@/services/engagement/engagement-events';
import { type EngagementNotification } from '@/types/engagement';
import { cn } from '@/utils/class-names';
import { safeInAppLink } from '@/utils/in-app-link';

import { formatReceived, openFailure, PAGE_SIZE } from '../engagement-model';

import styles from '../StudentEngagement.module.css';

/**
 * The student's engagement messages. Opening one tells the server first and then follows the
 * `link` the server returns, through the router and only when it is an app path. No link is
 * ever built here.
 */
export function EngagementMessagesPage() {
  const navigate = useNavigate();
  const notify = useNotify();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const list = useEngagementNotifications({ unreadOnly, page, pageSize: PAGE_SIZE });
  const open = useOpenEngagementNotification();
  const data = list.data;

  useEffect(() => {
    // Best effort and never awaited: a failed report changes nothing on screen.
    for (const item of data?.items ?? []) reportNotificationDisplayed(item.id, item.campaignId);
  }, [data]);

  const openMessage = async (item: EngagementNotification) => {
    if (busyId !== null) return;
    setBusyId(item.id);
    try {
      const { link } = await open.mutateAsync(item.id);
      const target = safeInAppLink(link);
      rememberEngagementContext({ campaignId: item.campaignId, notificationId: item.id });
      if (target) void navigate(target);
      else notify.info('The message is marked as read. It has nothing to open.');
    } catch (error: unknown) {
      notify.error(openFailure(error), { title: 'Message not opened' });
    } finally {
      setBusyId(null);
    }
  };

  const header = (
    <PageHeader
      title="Your messages"
      description="Reminders and tips to help you prepare for your next attempt."
      actions={<Link to={ROUTES.STUDENT_COMMUNICATION_PREFERENCES}>Communication preferences</Link>}
    />
  );

  if (list.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your messages">
        {header}
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-control-lg)" />
      </div>
    );
  }
  if (list.isError || !data) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="Your messages could not be loaded"
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      <div className={styles.toolbar}>
        <Checkbox
          label="Show unread messages only"
          checked={unreadOnly}
          onChange={(event) => {
            setUnreadOnly(event.target.checked);
            setPage(1);
          }}
        />
        <span className={styles.muted} role="status">
          {data.unreadCount === 0
            ? 'You have no unread messages.'
            : `${String(data.unreadCount)} unread`}
        </span>
      </div>
      {data.items.length === 0 ? (
        <EmptyState
          icon={BellOff}
          title={unreadOnly ? 'No unread messages' : 'No messages yet'}
          description={
            unreadOnly
              ? 'You have read all your messages.'
              : 'Reminders and tips for your next attempt will appear here.'
          }
        />
      ) : (
        <>
          <ul className={styles.list} aria-label="Messages">
            {data.items.map((item) => {
              const unread = item.openedAt === null;
              const hasLink = safeInAppLink(item.link) !== null;
              return (
                <li key={item.id} className={cn(styles.item, unread && styles.unread)}>
                  <div className={styles.itemHeader}>
                    <p className={styles.itemTitle}>{item.title}</p>
                    {unread ? (
                      <Badge tone="primary" size="sm" dot>
                        Unread
                      </Badge>
                    ) : (
                      <span className="srOnly">Read</span>
                    )}
                  </div>
                  {item.message && <p className={styles.message}>{item.message}</p>}
                  <p className={styles.meta}>
                    <time dateTime={item.receivedAt}>{formatReceived(item.receivedAt)}</time>
                  </p>
                  {(hasLink || unread) && (
                    <div className={styles.itemActions}>
                      <Button
                        size="sm"
                        variant={hasLink ? 'secondary' : 'tertiary'}
                        loading={busyId === item.id}
                        disabled={busyId !== null && busyId !== item.id}
                        aria-label={`${hasLink ? 'Open' : 'Mark as read'}: ${item.title}`}
                        leadingIcon={hasLink ? undefined : <Check aria-hidden="true" />}
                        trailingIcon={hasLink ? <ArrowRight aria-hidden="true" /> : undefined}
                        onClick={() => void openMessage(item)}
                      >
                        {hasLink ? 'Open' : 'Mark as read'}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            totalItems={data.totalItems}
            disabled={list.isFetching}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

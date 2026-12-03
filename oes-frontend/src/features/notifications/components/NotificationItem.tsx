import { ArrowRight, Check } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { type StudentNotification } from '@/types/notifications';
import { cn } from '@/utils/class-names';

import { CATEGORY_LABELS, formatNotificationTime } from '../notification-model';

import styles from '../Notifications.module.css';

export interface NotificationItemProps {
  notification: StudentNotification;
  /** Safe in-app destination, or null when the notification has no valid link. */
  href: string | null;
  busy: boolean;
  /** False without `notifications:update`: the item is shown but cannot be marked read here. */
  canMarkRead: boolean;
  onMarkRead: () => void;
  onOpen: (href: string) => void;
}

/** One notification. Unread is shown by a label and weight, not by color alone. */
export function NotificationItem({
  notification,
  href,
  busy,
  canMarkRead,
  onMarkRead,
  onOpen,
}: NotificationItemProps) {
  const { read, title, message, category, createdAt } = notification;
  return (
    <li className={cn(styles.item, !read && styles.unread)}>
      <div className={styles.itemHeader}>
        <p className={styles.itemTitle}>{title}</p>
        {read ? (
          <span className="srOnly">Read</span>
        ) : (
          <Badge tone="primary" size="sm" dot>
            Unread
          </Badge>
        )}
      </div>
      {message && <p className={styles.message}>{message}</p>}
      <p className={styles.meta}>
        {category && <span>{CATEGORY_LABELS[category]} · </span>}
        <time dateTime={createdAt}>{formatNotificationTime(createdAt)}</time>
      </p>
      {(href || (!read && canMarkRead)) && (
        <div className={styles.itemActions}>
          {href && (
            <Button
              size="sm"
              variant="secondary"
              trailingIcon={<ArrowRight aria-hidden="true" />}
              disabled={busy}
              aria-label={`Open: ${title}`}
              onClick={() => {
                onOpen(href);
              }}
            >
              Open
            </Button>
          )}
          {!read && canMarkRead && (
            <Button
              size="sm"
              variant="tertiary"
              leadingIcon={<Check aria-hidden="true" />}
              loading={busy}
              aria-label={`Mark as read: ${title}`}
              onClick={onMarkRead}
            >
              Mark as read
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

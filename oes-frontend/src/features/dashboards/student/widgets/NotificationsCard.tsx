import { Link } from 'react-router';
import { Bell, Megaphone } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type DashboardNotification } from '@/types/student-dashboard';

import { formatDateTime } from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';

import styles from '../StudentDashboard.module.css';

/** The student's own notifications and announcements, in the order the backend returns them. */
export function NotificationsCard({ notifications }: { notifications: DashboardNotification[] }) {
  const title = 'Notifications and announcements';
  const allHref = STUDENT_DESTINATIONS.notifications;
  if (notifications.length === 0) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={Bell}
          title="You're all caught up"
          description="There are no new notifications or announcements."
        />
      </Card>
    );
  }

  return (
    <Card
      as="section"
      aria-label={title}
      title={title}
      actions={allHref ? <Link to={allHref}>View all</Link> : undefined}
    >
      <ul className={styles.list}>
        {notifications.map((item) => {
          const Icon = item.kind === 'ANNOUNCEMENT' ? Megaphone : Bell;
          return (
            <li key={item.id} className={styles.listItem}>
              <div className={styles.itemHeader}>
                <Icon aria-hidden="true" className={styles.inlineIcon} />
                <p className={styles.itemTitle}>{item.title}</p>
                {item.read === false && (
                  <Badge tone="primary" size="sm">
                    Unread
                  </Badge>
                )}
              </div>
              {item.message && <p>{item.message}</p>}
              <p className={styles.meta}>
                {item.kind === 'ANNOUNCEMENT' ? 'Announcement' : 'Notification'} ·{' '}
                <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

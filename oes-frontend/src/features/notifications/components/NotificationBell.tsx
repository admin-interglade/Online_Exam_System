import { Bell } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';
import { Drawer } from '@/components/modals/Drawer';
import { useDisclosure } from '@/hooks/use-disclosure';
import { useUnreadNotificationCount } from '@/hooks/use-notifications';

import { bellLabel, formatUnreadCount } from '../notification-model';
import { NotificationCenter } from './NotificationCenter';

import styles from '../Notifications.module.css';

/**
 * Header bell with the backend's unread count; opens the notification centre. When the count
 * cannot be loaded, no number is shown rather than a wrong one.
 */
export function NotificationBell() {
  const centre = useDisclosure();
  const unread = useUnreadNotificationCount();
  const count = unread.isSuccess ? unread.data : undefined;
  const badge = formatUnreadCount(count);

  return (
    <>
      <span className={styles.bell}>
        <IconButton
          aria-label={bellLabel(count)}
          aria-haspopup="dialog"
          aria-expanded={centre.isOpen}
          icon={<Bell aria-hidden="true" />}
          onClick={() => {
            void unread.refetch();
            centre.open();
          }}
        />
        {badge && (
          <span className={styles.count} aria-hidden="true">
            {badge}
          </span>
        )}
      </span>
      <Drawer open={centre.isOpen} onClose={centre.close} title="Notifications">
        {centre.isOpen && <NotificationCenter unreadCount={count} onNavigate={centre.close} />}
      </Drawer>
    </>
  );
}

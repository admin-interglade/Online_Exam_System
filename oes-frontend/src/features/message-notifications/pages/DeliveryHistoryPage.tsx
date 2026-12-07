import { Link } from 'react-router';

import { PageHeader } from '@/components/common/PageHeader';
import { useMessageNotificationOptions } from '@/hooks/use-messaging-queries';

import { DeliveryTable } from '../components/DeliveryTable';
import { NotificationFilters } from '../components/NotificationFilters';
import { MESSAGE_NOTIFICATION_PATHS } from '../paths';
import { useNotificationQuery } from '../use-notification-query';

import styles from '../MessageNotifications.module.css';

/** Every SMS and WhatsApp message the organization queued; filters and page live in the URL. */
export function DeliveryHistoryPage() {
  const state = useNotificationQuery();
  const options = useMessageNotificationOptions();
  const search = state.search === '' ? '' : `?${state.search}`;
  return (
    <div className={styles.page}>
      <PageHeader
        title="Delivery history"
        description="Every SMS and WhatsApp message the portal queued, with its template, provider and delivery status. Phone numbers are always masked."
        breadcrumbs={<Link to={MESSAGE_NOTIFICATION_PATHS.dashboard}>Back to the dashboard</Link>}
      />
      <DeliveryTable
        state={state}
        timeZone={options.data?.timeZone}
        caption="Delivery history"
        returnPath={`${MESSAGE_NOTIFICATION_PATHS.history}${search}`}
        toolbar={<NotificationFilters state={state} options={options.data} showSearch />}
      />
    </div>
  );
}

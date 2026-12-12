import { useState } from 'react';

import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useRetryMessageNotification } from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { type MessageNotificationSummary } from '@/types/messaging';

import { CHANNEL_LABEL, retryFailure } from '../notification-labels';

import styles from '../MessageNotifications.module.css';

/**
 * Confirms sending a failed message again. One confirmed click is one request: the backend
 * queues the message and sends it; the browser never repeats the request on its own.
 */
export function RetryDialog({
  target,
  onClose,
}: {
  /** Offered only for a notification whose `allowedActions` lists RETRY. */
  target: Pick<
    MessageNotificationSummary,
    'notificationId' | 'reference' | 'channel' | 'recipientPhone' | 'eventLabel'
  > | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const retry = useRetryMessageNotification();
  const [refusal, setRefusal] = useState<string | null>(null);
  const close = () => {
    setRefusal(null);
    onClose();
  };

  return (
    <ConfirmDialog
      open={target !== null}
      title={`Send ${target?.reference ?? ''} again?`}
      description={
        <span className={styles.column}>
          <span>
            The {target ? CHANNEL_LABEL[target.channel] : ''} message “{target?.eventLabel}” to{' '}
            {target?.recipientPhone} is put back in the queue and sent once more with the template
            version it was created with. The recipient may receive it twice if the earlier attempt
            did arrive.
          </span>
          {refusal && (
            <strong role="alert" className={styles.name}>
              {refusal}
            </strong>
          )}
        </span>
      }
      confirmLabel="Send again"
      onCancel={close}
      onConfirm={async () => {
        if (!target || retry.isPending) return;
        setRefusal(null);
        const updated = await retry.mutateAsync(target.notificationId);
        notify.success(`${updated.reference} is queued and will be sent again shortly.`, {
          title: 'Queued again',
        });
        close();
      }}
      onError={(error) => {
        const message = retryFailure(error);
        setRefusal(message);
        notify.error(message, { title: 'Not queued' });
      }}
    />
  );
}

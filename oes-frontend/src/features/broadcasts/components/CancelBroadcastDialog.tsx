import { useState } from 'react';

import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useCancelBroadcast } from '@/hooks/use-broadcast-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';

import styles from '../Broadcasts.module.css';

export interface CancelTarget {
  broadcastId: string;
  title: string;
}

/** Confirms the cancellation of a scheduled broadcast. The server refuses once it has started. */
export function CancelBroadcastDialog({
  target,
  onClose,
}: {
  target: CancelTarget | null;
  onClose: () => void;
}) {
  const cancel = useCancelBroadcast();
  const notify = useNotify();
  const [failure, setFailure] = useState<string | null>(null);
  const close = () => {
    setFailure(null);
    onClose();
  };
  return (
    <ConfirmDialog
      open={target !== null}
      title="Cancel this broadcast?"
      tone="danger"
      confirmLabel="Cancel broadcast"
      cancelLabel="Keep it scheduled"
      description={
        <span className={styles.summary}>
          <span>
            “{target?.title}” will not be sent. A broadcast can be cancelled only before processing
            starts; once it has started, notifications are already on their way and it cannot be
            stopped. A cancelled broadcast cannot be scheduled again.
          </span>
          {failure !== null && (
            <span role="alert">
              <strong>Not cancelled.</strong> {failure}
            </span>
          )}
        </span>
      }
      onCancel={close}
      onConfirm={async () => {
        if (!target) return;
        await cancel.mutateAsync(target.broadcastId);
        notify.success(`“${target.title}” was cancelled. Nothing was sent.`, {
          title: 'Broadcast cancelled',
        });
        close();
      }}
      onError={(error) => {
        const kind = normalizeApiError(error).kind;
        setFailure(
          kind === 'conflict'
            ? 'This broadcast has already started, so it can no longer be cancelled.'
            : kind === 'forbidden'
              ? 'You do not have permission to cancel broadcasts.'
              : 'The broadcast could not be cancelled. Try again.',
        );
      }}
    />
  );
}

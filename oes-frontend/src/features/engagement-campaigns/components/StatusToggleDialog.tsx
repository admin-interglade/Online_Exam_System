import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useChangeCampaignStatus } from '@/hooks/use-engagement';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { CAMPAIGN_INVALID_CODE } from '@/services/engagement/engagement-service';

export interface StatusToggleTarget {
  id: string;
  name: string;
  /** The status the campaign has now; the dialog moves it to the other one. */
  status: 'ACTIVE' | 'PAUSED' | 'DRAFT';
}

/**
 * Confirms pausing or resuming one campaign. Resuming a draft or paused campaign asks the server
 * to activate it, which checks the whole configuration (422 `CAMPAIGN_INVALID`).
 */
export function StatusToggleDialog({
  target,
  onClose,
}: {
  target: StatusToggleTarget | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const change = useChangeCampaignStatus();
  const pausing = target?.status === 'ACTIVE';
  const name = target?.name ?? '';

  return (
    <ConfirmDialog
      open={target !== null}
      title={pausing ? `Pause “${name}”?` : `Activate “${name}”?`}
      confirmLabel={pausing ? 'Pause campaign' : 'Activate campaign'}
      tone={pausing ? 'danger' : 'default'}
      description={
        pausing
          ? 'No new messages are created while it is paused. Messages already queued are not affected. You can resume it at any time.'
          : 'It starts reaching eligible students on the next run, within its start and end dates.'
      }
      onCancel={onClose}
      onConfirm={async () => {
        if (!target) return;
        await change.mutateAsync({ id: target.id, status: pausing ? 'PAUSED' : 'ACTIVE' });
        notify.success(pausing ? `“${name}” is paused.` : `“${name}” is active.`, {
          title: pausing ? 'Campaign paused' : 'Campaign active',
        });
        onClose();
      }}
      onError={(error) => {
        const apiError = normalizeApiError(error);
        notify.error(
          apiError.code === CAMPAIGN_INVALID_CODE
            ? 'The campaign cannot be activated until its configuration is valid. Open it and fix the settings.'
            : apiError.kind === 'forbidden'
              ? 'You do not have permission to change campaigns.'
              : 'The status could not be changed. Nothing was changed. Try again.',
          { title: 'Status not changed' },
        );
        onClose();
      }}
    />
  );
}

import { useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';

export interface ReasonDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'default' | 'danger';
  reasonLabel?: string;
  /** Resolves on success (the dialog closes); rejects to keep it open with `failureMessage`. */
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
  failureMessage: (error: unknown) => string;
}

const MIN_REASON = 5;

/**
 * Confirmation for a sensitive action that needs a written reason. The confirm button stays
 * disabled until the reason is long enough and while the request runs, so it cannot be sent twice.
 */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  tone = 'default',
  reasonLabel = 'Reason',
  onConfirm,
  onCancel,
  failureMessage,
}: ReasonDialogProps) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const descriptionId = useId();

  // Start empty each time the dialog opens (state adjusted during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason('');
      setFailure(null);
    }
  }

  const trimmed = reason.trim();
  const submit = async () => {
    if (busy || trimmed.length < MIN_REASON) return;
    setBusy(true);
    setFailure(null);
    try {
      await onConfirm(trimmed);
    } catch (error: unknown) {
      setFailure(failureMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      preventClose={busy}
      footer={
        <>
          <Button variant="tertiary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={busy}
            disabled={trimmed.length < MIN_REASON}
            onClick={() => void submit()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p id={descriptionId}>{description}</p>
      <Textarea
        label={reasonLabel}
        required
        rows={3}
        maxLength={500}
        value={reason}
        helperText={`At least ${String(MIN_REASON)} characters. Recorded in the audit history.`}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
      {failure && (
        <Alert status="error" title="Not done">
          {failure}
        </Alert>
      )}
    </Modal>
  );
}

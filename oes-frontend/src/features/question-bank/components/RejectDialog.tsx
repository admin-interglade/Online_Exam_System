import { useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';

import { MAX_REASON_LENGTH } from '../access';
import { checkReason } from '../list-model';

export interface RejectDialogProps {
  open: boolean;
  count: number;
  pending: boolean;
  onReject: (reason: string) => void;
  onCancel: () => void;
}

/** Asks for the reason a question is rejected; the backend refuses a rejection without one. */
export function RejectDialog({ open, count, pending, onReject, onCancel }: RejectDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setReason('');
    setError(null);
    onCancel();
  };
  const submit = () => {
    const problem = checkReason(reason, MAX_REASON_LENGTH);
    setError(problem);
    if (!problem) onReject(reason.trim());
  };
  return (
    <Modal
      open={open}
      onClose={close}
      preventClose={pending}
      title={count === 1 ? 'Reject this question?' : `Reject ${String(count)} questions?`}
      description="Rejected questions are never used in templates or exams. You can approve them later after they are corrected."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button variant="danger" onClick={submit} loading={pending}>
            Reject
          </Button>
        </>
      }
    >
      <Textarea
        label="Reason"
        required
        maxLength={MAX_REASON_LENGTH}
        value={reason}
        error={error ?? undefined}
        helperText="Shown to the question author, for example “The answer should be 12, not 21.”"
        onChange={(event) => {
          setReason(event.target.value);
          if (error) setError(null);
        }}
      />
    </Modal>
  );
}

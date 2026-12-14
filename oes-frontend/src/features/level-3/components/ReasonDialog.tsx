import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { REASON_MAX } from '@/types/level-3';

import { describeLevel3Failure, type Level3Failure, validateReason } from '../level-3-model';

import styles from '../Level3.module.css';

/** Asks for a reason (recorded in the audit log) before a destructive or revising action. */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  run,
  onDone,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  run: (reason: string) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    const problem = validateReason(reason);
    setError(problem);
    if (problem) return;
    setPending(true);
    setFailure(null);
    try {
      await run(reason.trim());
      onDone();
      onClose();
    } catch (caught) {
      setFailure(describeLevel3Failure(caught, 'allocate'));
      setPending(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={pending}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={pending} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <div className={styles.column}>
        <Textarea
          label="Reason"
          required
          showCounter
          maxLength={REASON_MAX}
          value={reason}
          error={error}
          onChange={(event) => {
            setReason(event.target.value);
            setError(undefined);
          }}
        />
      </div>
    </Modal>
  );
}

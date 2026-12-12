import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { REASON_MAX } from '@/types/level3-results';

import {
  describeResultsFailure,
  type ResultsAction,
  type ResultsFailure,
  validateReason,
} from '../level3-results-model';

import styles from '../Level3Results.module.css';

/** Asks for a reason (recorded in the audit log) before a manual or corrective action. */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  action,
  danger = false,
  run,
  onDone,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  action: ResultsAction;
  danger?: boolean;
  run: (reason: string) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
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
      setFailure(describeResultsFailure(caught, action));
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
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={pending}
            onClick={() => void submit()}
          >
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

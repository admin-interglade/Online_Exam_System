import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';

import {
  describeResultsFailure,
  type ResultsAction,
  type ResultsFailure,
} from '../level3-results-model';

/** A plain yes/no confirmation for an irreversible step (finalize, publish). */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  action,
  run,
  onDone,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  action: ResultsAction;
  run: () => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    try {
      await run();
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
          <Button loading={pending} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
    </Modal>
  );
}

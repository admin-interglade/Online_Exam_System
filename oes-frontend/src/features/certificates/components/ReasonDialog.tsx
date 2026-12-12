import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { normalizeApiError } from '@/services/api/api-error';
import { REASON_MAX } from '@/types/certificates';

import { type ActionFailure, describeFailure, validateReason } from '../certificate-model';

import styles from '../Certificates.module.css';

/**
 * Confirmation of a sensitive certificate action that needs a reason (revoke, regenerate). The
 * reason is recorded in the certificate history and the audit log. Submitting twice is ignored.
 */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  tone = 'default',
  action,
  onSubmit,
  onDone,
  onStale,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'default' | 'danger';
  /** Verb for error titles, e.g. "revoke the certificate". */
  action: string;
  onSubmit: (reason: string) => Promise<unknown>;
  onDone: () => void;
  /** The server says the data on screen is out of date. */
  onStale: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    const problem = validateReason(reason);
    setError(problem);
    if (problem) return;
    setFailure(null);
    setPending(true);
    try {
      await onSubmit(reason.trim());
      onDone();
    } catch (thrown: unknown) {
      const described = describeFailure(normalizeApiError(thrown), action);
      setFailure(described);
      if (described.reload) onStale();
    } finally {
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
            variant={tone === 'danger' ? 'danger' : 'primary'}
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

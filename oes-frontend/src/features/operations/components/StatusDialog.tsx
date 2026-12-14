import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { type LifecycleStatus } from '@/types/operations';

import {
  describeOpsFailure,
  isReopen,
  NOTE_MAX,
  type OpsFailure,
  STATUS_TEXT,
  validateNote,
} from '../operations-model';

import styles from '../Operations.module.css';

/** Moves an alert or incident to another status, with a note that is kept in its history. */
export function StatusDialog({
  title,
  current,
  choices,
  run,
  onClose,
}: {
  title: string;
  current: LifecycleStatus;
  choices: readonly LifecycleStatus[];
  run: (status: LifecycleStatus, note: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<LifecycleStatus | null>(choices[0] ?? null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ status?: string; note?: string }>({});
  const [failure, setFailure] = useState<OpsFailure | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (pending) return;
    const next: { status?: string; note?: string } = {};
    if (!status) next.status = 'Choose a status.';
    const noteProblem = validateNote(note, status !== null && isReopen(current, status));
    if (noteProblem) next.note = noteProblem;
    setErrors(next);
    if (!status || next.note) return;
    setPending(true);
    setFailure(null);
    try {
      await run(status, note.trim());
      onClose();
    } catch (caught) {
      setFailure(describeOpsFailure(caught, 'status'));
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
      description={`Now: ${STATUS_TEXT[current].label}`}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={pending} onClick={() => void submit()}>
            Change status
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
        <Select
          label="New status"
          required
          options={choices.map((value) => ({ value, label: STATUS_TEXT[value].label }))}
          value={status}
          error={errors.status}
          onChange={(value) => {
            setStatus(value as LifecycleStatus | null);
            setErrors({});
          }}
        />
        <Textarea
          label="Note"
          showCounter
          maxLength={NOTE_MAX}
          value={note}
          error={errors.note}
          helperText={
            status !== null && isReopen(current, status)
              ? 'A note is needed to reopen a resolved item.'
              : 'Optional. Kept in the history.'
          }
          onChange={(event) => {
            setNote(event.target.value);
            setErrors({});
          }}
        />
      </div>
    </Modal>
  );
}

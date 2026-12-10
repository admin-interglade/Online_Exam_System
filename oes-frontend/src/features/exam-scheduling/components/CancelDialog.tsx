import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import { useCancelExamEvent, useRefreshEvent } from '@/hooks/use-exam-scheduling';
import { type CancelResult, type ExamEventDetail } from '@/types/exam-scheduling';

import {
  describeSchedulingFailure,
  formatWindow,
  plural,
  queuedText,
  type SchedulingFailure,
  validateCancelReason,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';

import styles from '../ExamScheduling.module.css';

/**
 * Cancels an event after a confirmation that names it and its time, warns that students and
 * schools may be notified, and requires a reason. Registrations are kept (nothing is deleted).
 * The result shows what the server confirmed, including how many notifications it queued.
 */
export function CancelDialog({
  event,
  timeZone,
  maxReason,
  onClose,
}: {
  event: ExamEventDetail;
  timeZone: string;
  maxReason: number;
  onClose: () => void;
}) {
  const cancel = useCancelExamEvent(event.id);
  const refresh = useRefreshEvent();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const [result, setResult] = useState<CancelResult | null>(null);

  const confirm = () => {
    if (cancel.isPending) return;
    const problem = validateCancelReason(reason, maxReason);
    setError(problem);
    if (problem) return;
    setFailure(null);
    cancel.mutate(
      { reason: reason.trim(), expectedUpdatedAt: event.updatedAt },
      {
        onSuccess: setResult,
        onError: (failed) => {
          const described = describeSchedulingFailure(failed, 'cancel');
          setFailure(described);
          if (described.reload) void refresh(event.id);
        },
      },
    );
  };

  if (result) {
    return (
      <Modal
        open
        size="md"
        onClose={onClose}
        title="Event cancelled"
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <Alert status="success" title={`${result.event.name} was cancelled`}>
          The server confirmed the cancellation. New registrations and slot assignments are switched
          off. {queuedText(result.notifications.students, result.notifications.schools)}
        </Alert>
        <p className={styles.note}>
          Existing registrations and slot assignments are kept for the record.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={cancel.isPending}
      title={`Cancel ${event.name}?`}
      description={`Scheduled ${formatWindow(event.startsAt, event.endsAt, timeZone)} (${timeZone}).`}
      footer={
        <>
          <Button variant="secondary" disabled={cancel.isPending} onClick={onClose}>
            Keep event
          </Button>
          <Button variant="danger" loading={cancel.isPending} onClick={confirm}>
            Cancel this event
          </Button>
        </>
      }
    >
      {failure && <FailureAlert failure={failure} />}
      <Alert status="warning" title="Students and schools may be notified">
        {event.registeredCount !== null && event.registeredCount > 0
          ? `${plural(event.registeredCount, 'student')} registered for this event. `
          : ''}
        Cancelling stops new registrations and slot assignments. It cannot be undone here. Existing
        registrations are kept for the record.
      </Alert>
      <Textarea
        label="Reason for cancelling"
        required
        showCounter
        maxLength={maxReason}
        value={reason}
        error={error}
        onChange={(input) => {
          setReason(input.target.value);
          setError(undefined);
        }}
      />
    </Modal>
  );
}

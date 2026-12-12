import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { Modal } from '@/components/modals/Modal';
import { useMoveAssignment } from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import { type AssignmentItem, type ExamEventDetail } from '@/types/exam-scheduling';

import {
  describeSchedulingFailure,
  formatCount,
  formatDateTime,
  queuedText,
  type SchedulingFailure,
  slotName,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';

import styles from '../ExamScheduling.module.css';

/**
 * Moves a registered student to another open slot (central admins). Capacity comes from the
 * backend; if the target filled up meanwhile the backend refuses and the list is re-read.
 */
export function MoveDialog({
  event,
  item,
  timeZone,
  onClose,
}: {
  event: ExamEventDetail;
  item: AssignmentItem;
  timeZone: string;
  onClose: () => void;
}) {
  const move = useMoveAssignment(event.id);
  const notify = useNotify();
  const [slotId, setSlotId] = useState<string | null>(null);
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const targets = event.slots.filter((slot) => slot.id !== item.slot?.id);

  const confirm = () => {
    if (slotId === null || move.isPending) return;
    setFailure(null);
    move.mutate(
      { registrationId: item.registrationId, slotId },
      {
        onSuccess: (result) => {
          notify.success(
            `${item.student.fullName} was moved to ${slotName(result.slot, timeZone)}. ${queuedText(
              result.notifications.students,
              result.notifications.schools,
            )}`,
            { title: 'Student moved' },
          );
          onClose();
        },
        onError: (error) => {
          setFailure(describeSchedulingFailure(error, 'move'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={move.isPending}
      title={`Move ${item.student.fullName}`}
      description={`Currently in ${item.slot ? slotName(item.slot, timeZone) : 'no slot'}.`}
      footer={
        <>
          <Button variant="secondary" disabled={move.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={move.isPending} disabled={slotId === null} onClick={confirm}>
            Move student
          </Button>
        </>
      }
    >
      {failure && <FailureAlert failure={failure} />}
      <div className={styles.form}>
        <Select
          label="New slot"
          required
          options={targets.map((slot) => ({
            value: slot.id,
            label: `${slotName(slot, timeZone)} · ${formatDateTime(slot.startsAt, timeZone)} · ${formatCount(slot.remainingCapacity)} places left`,
            disabled: slot.status !== 'OPEN',
          }))}
          value={slotId}
          placeholder="Choose a slot"
          onChange={setSlotId}
        />
        {targets.length === 0 && (
          <Alert status="info" title="No other slot">
            Add another slot to this event before moving students.
          </Alert>
        )}
      </div>
    </Modal>
  );
}

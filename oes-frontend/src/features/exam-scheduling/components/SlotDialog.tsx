import { type SyntheticEvent, useId, useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCreateSlot, useRefreshEvent, useUpdateSlot } from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type EventSlot, type ExamEventDetail } from '@/types/exam-scheduling';

import {
  backendFieldErrors,
  describeSchedulingFailure,
  type FieldErrors,
  formatDateTime,
  formatWindow,
  type SchedulingFailure,
  SLOT_FIELDS,
  SLOT_LABEL_MAX,
  slotChanges,
  type SlotField,
  type SlotForm,
  slotFormFrom,
  slotInputFrom,
  validateSlotForm,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';

import styles from '../ExamScheduling.module.css';

/**
 * Adds a slot or edits one. Times must lie inside the exam window and the capacity must be a
 * positive whole number; the backend checks both again and refuses a capacity below the number
 * of students already assigned. Success is shown only after the backend confirms.
 */
export function SlotDialog({
  event,
  slot,
  timeZone,
  maxCapacity,
  onClose,
}: {
  event: ExamEventDetail;
  slot: EventSlot | null;
  timeZone: string;
  maxCapacity: number;
  onClose: () => void;
}) {
  const create = useCreateSlot(event.id);
  const update = useUpdateSlot(event.id);
  const refresh = useRefreshEvent();
  const notify = useNotify();
  const formId = useId();
  const [form, setForm] = useState<SlotForm>(() => slotFormFrom(slot, timeZone));
  const [errors, setErrors] = useState<FieldErrors<SlotField>>({});
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const pending = create.isPending || update.isPending;

  const set = (field: SlotField, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const fail = (error: unknown) => {
    const apiError = normalizeApiError(error);
    const described = describeSchedulingFailure(apiError, 'slot');
    const found = backendFieldErrors(apiError, SLOT_FIELDS);
    if (apiError.code === 'SLOT_CAPACITY_BELOW_ASSIGNED') {
      found.capacity = 'This is lower than the number of students already assigned.';
    }
    setErrors(found);
    setFailure(described);
    if (described.reload) void refresh(event.id);
  };

  const submit = (submitEvent: SyntheticEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    if (pending) return;
    const found = validateSlotForm(form, event, timeZone, maxCapacity);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure(null);
    const done = () => {
      notify.success(slot ? 'The slot was updated.' : 'The slot was added.', {
        title: 'Slot saved',
      });
      onClose();
    };
    if (slot === null) {
      create.mutate(slotInputFrom(form, timeZone), { onSuccess: done, onError: fail });
      return;
    }
    const changes = slotChanges(form, slot, timeZone);
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    update.mutate(
      { slotId: slot.id, input: changes, expectedUpdatedAt: slot.updatedAt ?? event.updatedAt },
      { onSuccess: done, onError: fail },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={pending}
      title={slot ? 'Edit slot' : 'Add slot'}
      description={`Exam window: ${formWindow(event, timeZone)}.`}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {slot ? 'Save slot' : 'Add slot'}
          </Button>
        </>
      }
    >
      {failure && <FailureAlert failure={failure} />}
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <TextInput
          label="Label (optional)"
          maxLength={SLOT_LABEL_MAX}
          value={form.label}
          error={errors.label}
          onChange={(input) => {
            set('label', input.target.value);
          }}
        />
        <div className={styles.pair}>
          <TextInput
            label="Slot start"
            type="datetime-local"
            required
            helperText={`Time zone: ${timeZone}`}
            value={form.startsAt}
            error={errors.startsAt}
            onChange={(input) => {
              set('startsAt', input.target.value);
            }}
          />
          <TextInput
            label="Slot end"
            type="datetime-local"
            required
            helperText={`Time zone: ${timeZone}`}
            value={form.endsAt}
            error={errors.endsAt}
            onChange={(input) => {
              set('endsAt', input.target.value);
            }}
          />
        </div>
        <TextInput
          label="Maximum capacity"
          required
          inputMode="numeric"
          helperText={
            slot && slot.registeredCount !== null
              ? `${slot.registeredCount.toLocaleString('en-IN')} students are assigned now. The capacity cannot go below that.`
              : `A whole number from 1 to ${maxCapacity.toLocaleString('en-IN')}.`
          }
          value={form.capacity}
          error={errors.capacity}
          onChange={(input) => {
            set('capacity', input.target.value);
          }}
        />
      </form>
    </Modal>
  );
}

function formWindow(event: ExamEventDetail, timeZone: string): string {
  return event.startsAt && event.endsAt
    ? formatWindow(event.startsAt, event.endsAt, timeZone)
    : formatDateTime(event.startsAt, timeZone);
}

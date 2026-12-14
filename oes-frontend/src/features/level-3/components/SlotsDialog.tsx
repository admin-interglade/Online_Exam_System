import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCreateSlot, useDeleteSlot, useSlots, useUpdateSlot } from '@/hooks/use-level-3';
import { type Slot, type Venue } from '@/types/level-3';

import {
  ACTIVE_TEXT,
  describeLevel3Failure,
  EMPTY_SLOT,
  formatClock,
  formatDay,
  formatTimeRange,
  type Level3Failure,
  type SlotErrors,
  type SlotValues,
  toSlotInput,
  validateSlot,
} from '../level-3-model';
import { Feedback } from './Feedback';

import styles from '../Level3.module.css';

const fromSlot = (slot: Slot): SlotValues => ({
  examDate: slot.examDate,
  reportingTime: slot.reportingTime,
  startTime: slot.startTime,
  endTime: slot.endTime,
  capacity: String(slot.capacity),
});

/** The exam slots of one venue: add, edit, deactivate and delete (when nobody is allocated). */
export function SlotsDialog({
  examId,
  venue,
  manage,
  onClose,
}: {
  examId: string;
  venue: Venue;
  manage: boolean;
  onClose: () => void;
}) {
  const slots = useSlots(examId, venue.id);
  const create = useCreateSlot(examId);
  const update = useUpdateSlot(examId);
  const remove = useDeleteSlot(examId);
  const [editing, setEditing] = useState<Slot | 'new' | null>(null);
  const [values, setValues] = useState<SlotValues>(EMPTY_SLOT);
  const [errors, setErrors] = useState<SlotErrors>({});
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = create.isPending || update.isPending || remove.isPending;

  const open = (slot: Slot | 'new') => {
    setEditing(slot);
    setValues(slot === 'new' ? EMPTY_SLOT : fromSlot(slot));
    setErrors({});
    setFailure(null);
    setNotice(null);
  };

  const field = (name: keyof SlotValues, label: string, type = 'text') => (
    <TextInput
      label={label}
      type={type}
      required
      value={values[name]}
      error={errors[name]}
      onChange={(event) => {
        setValues((current) => ({ ...current, [name]: event.target.value }));
        setErrors((current) => ({ ...current, [name]: undefined }));
      }}
    />
  );

  const save = () => {
    if (pending || editing === null) return;
    const slot = editing === 'new' ? null : editing;
    const found = validateSlot(values, venue.capacity, slot?.allocatedCount ?? 0);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure(null);
    const handlers = {
      onSuccess: () => {
        setNotice(slot ? 'The slot was updated.' : 'The slot was added.');
        setEditing(null);
      },
      onError: (error: unknown) => {
        setFailure(describeLevel3Failure(error, 'slot'));
      },
    };
    if (slot) {
      update.mutate({ venueId: venue.id, slotId: slot.id, values: toSlotInput(values) }, handlers);
    } else {
      create.mutate({ venueId: venue.id, values: toSlotInput(values) }, handlers);
    }
  };

  const toggle = (slot: Slot) => {
    setFailure(null);
    setNotice(null);
    update.mutate(
      {
        venueId: venue.id,
        slotId: slot.id,
        values: { status: slot.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' },
      },
      {
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'slot'));
        },
      },
    );
  };

  const erase = (slot: Slot) => {
    setFailure(null);
    setNotice(null);
    remove.mutate(
      { venueId: venue.id, slotId: slot.id },
      {
        onSuccess: () => {
          setNotice('The slot was deleted.');
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'slot'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`Slots at ${venue.name}`}
      description={`Venue capacity ${String(venue.capacity)}. A slot cannot hold more than the venue.`}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <Feedback failure={failure} notice={notice} />
      {slots.isError && (
        <Alert status="error" title="We couldn't load the slots">
          {describeLevel3Failure(slots.error, 'load').message}
        </Alert>
      )}
      <div className={styles.column}>
        {slots.isPending && <p className={styles.muted}>Loading slots…</p>}
        {slots.data?.length === 0 && <p className={styles.muted}>No slots yet.</p>}
        <ul className={styles.list} aria-label="Slots">
          {slots.data?.map((slot) => (
            <li key={slot.id} className={styles.actions}>
              <span className={styles.stack}>
                <span className={styles.name}>
                  {formatDay(slot.examDate)} · {formatTimeRange(slot.startTime, slot.endTime)}
                </span>
                <span className={styles.muted}>
                  Reporting {formatClock(slot.reportingTime)} · {slot.allocatedCount} of{' '}
                  {slot.capacity} allocated
                </span>
              </span>
              <Badge tone={ACTIVE_TEXT[slot.status].tone} dot>
                {ACTIVE_TEXT[slot.status].label}
              </Badge>
              {manage && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    leadingIcon={<Pencil aria-hidden="true" />}
                    onClick={() => {
                      open(slot);
                    }}
                  >
                    Edit slot
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => {
                      toggle(slot);
                    }}
                  >
                    {slot.status === 'ACTIVE' ? 'Deactivate slot' : 'Activate slot'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={pending}
                    leadingIcon={<Trash2 aria-hidden="true" />}
                    onClick={() => {
                      erase(slot);
                    }}
                  >
                    Delete slot
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        {manage && editing === null && (
          <div className={styles.actions}>
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => {
                open('new');
              }}
            >
              Add slot
            </Button>
          </div>
        )}
        {editing !== null && (
          <div className={styles.column}>
            <h3>{editing === 'new' ? 'New slot' : 'Edit slot'}</h3>
            <div className={styles.row}>
              {field('examDate', 'Exam date', 'date')}
              {field('reportingTime', 'Reporting time', 'time')}
              {field('startTime', 'Start time', 'time')}
              {field('endTime', 'End time', 'time')}
              {field('capacity', 'Capacity', 'number')}
            </div>
            <div className={styles.actions}>
              <Button loading={pending} onClick={save}>
                Save slot
              </Button>
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setEditing(null);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

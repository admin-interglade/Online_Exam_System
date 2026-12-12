import { useState } from 'react';
import { Plus } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Modal } from '@/components/modals/Modal';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDeleteSlot, useRefreshEvent } from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import { type EventSlot, type ExamEventDetail } from '@/types/exam-scheduling';

import {
  describeSchedulingFailure,
  formatCount,
  formatDateTime,
  type SchedulingFailure,
  SLOT_STATUS_TEXT,
  slotName,
} from '../scheduling-model';
import { FailureAlert } from './FailureAlert';
import { SlotDialog } from './SlotDialog';

import styles from '../ExamScheduling.module.css';

/**
 * The event's slots with the backend's own capacity, registered and remaining numbers (never
 * recomputed here). A full slot is flagged in text. Add, edit and delete follow the server's
 * `manageSlots` permission for this event.
 */
export function SlotsPanel({
  event,
  timeZone,
  maxCapacity,
}: {
  event: ExamEventDetail;
  timeZone: string;
  maxCapacity: number;
}) {
  const manage = event.allowedActions?.manageSlots === true;
  const [editing, setEditing] = useState<EventSlot | 'new' | null>(null);
  const [removing, setRemoving] = useState<EventSlot | null>(null);
  const full = event.slots.filter((slot) => slot.status === 'FULL');

  const columns: DataTableColumn<EventSlot>[] = [
    {
      id: 'slot',
      header: 'Slot',
      hideable: false,
      cell: (slot) => (
        <span className={styles.stack}>
          <span className={styles.name}>{slotName(slot, timeZone)}</span>
          <span className={styles.muted}>
            {formatDateTime(slot.startsAt, timeZone)} to {formatDateTime(slot.endsAt, timeZone)}
          </span>
        </span>
      ),
    },
    {
      id: 'capacity',
      header: 'Capacity',
      align: 'end',
      cell: (slot) => formatCount(slot.capacity),
    },
    {
      id: 'registered',
      header: 'Registered',
      align: 'end',
      cell: (slot) => formatCount(slot.registeredCount),
    },
    {
      id: 'remaining',
      header: 'Remaining',
      align: 'end',
      cell: (slot) => formatCount(slot.remainingCapacity),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (slot) => (
        <Badge tone={SLOT_STATUS_TEXT[slot.status].tone} dot>
          {SLOT_STATUS_TEXT[slot.status].label}
        </Badge>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      {full.length > 0 && (
        <Alert
          status="warning"
          title={`${String(full.length)} ${full.length === 1 ? 'slot is' : 'slots are'} full`}
        >
          No more students can be assigned to a full slot. Raise its capacity or add another slot.
        </Alert>
      )}
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<Plus aria-hidden="true" />}
            onClick={() => {
              setEditing('new');
            }}
          >
            Add slot
          </Button>
        </div>
      )}
      <DataTable
        caption="Slots"
        hideCaption
        columns={columns}
        rows={[...event.slots]}
        getRowId={(slot) => slot.id}
        getRowLabel={(slot) => slotName(slot, timeZone)}
        showColumnToggle={false}
        rowActions={
          manage
            ? (slot) =>
                slot.status === 'CANCELLED'
                  ? []
                  : [
                      {
                        id: 'edit',
                        label: 'Edit slot',
                        onSelect: () => {
                          setEditing(slot);
                        },
                      },
                      {
                        id: 'delete',
                        label: 'Remove slot',
                        onSelect: () => {
                          setRemoving(slot);
                        },
                      },
                    ]
            : undefined
        }
        emptyState={
          <EmptyState
            title="No slots yet"
            description={
              event.allocationMode === 'SELF_SELECT'
                ? 'Students choose a slot themselves, so this event needs at least one before it can be scheduled.'
                : 'Slots are optional. Add them to split the exam window into sittings with a capacity.'
            }
          />
        }
      />
      {editing !== null && (
        <SlotDialog
          event={event}
          slot={editing === 'new' ? null : editing}
          timeZone={timeZone}
          maxCapacity={maxCapacity}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {removing && (
        <RemoveSlotDialog
          eventId={event.id}
          slot={removing}
          timeZone={timeZone}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
    </div>
  );
}

function RemoveSlotDialog({
  eventId,
  slot,
  timeZone,
  onClose,
}: {
  eventId: string;
  slot: EventSlot;
  timeZone: string;
  onClose: () => void;
}) {
  const remove = useDeleteSlot(eventId);
  const refresh = useRefreshEvent();
  const notify = useNotify();
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);

  const confirm = () => {
    if (remove.isPending) return;
    setFailure(null);
    remove.mutate(slot.id, {
      onSuccess: () => {
        notify.success('The slot was removed.', { title: 'Slot removed' });
        onClose();
      },
      onError: (error) => {
        const described = describeSchedulingFailure(error, 'delete-slot');
        setFailure(described);
        if (described.reload) void refresh(eventId);
      },
    });
  };

  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      preventClose={remove.isPending}
      title={`Remove ${slotName(slot, timeZone)}?`}
      description="Only a slot with no students assigned can be removed."
      footer={
        <>
          <Button variant="secondary" disabled={remove.isPending} onClick={onClose}>
            Keep slot
          </Button>
          <Button variant="danger" loading={remove.isPending} onClick={confirm}>
            Remove slot
          </Button>
        </>
      }
    >
      {failure && <FailureAlert failure={failure} />}
      <p>
        {formatDateTime(slot.startsAt, timeZone)} to {formatDateTime(slot.endsAt, timeZone)}
        {slot.registeredCount !== null && slot.registeredCount > 0
          ? ` · ${formatCount(slot.registeredCount)} students assigned`
          : ''}
      </p>
    </Modal>
  );
}

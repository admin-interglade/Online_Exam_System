import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { Modal } from '@/components/modals/Modal';
import {
  useAllocate,
  useAllocationHistory,
  useAutoAllocate,
  useReallocate,
  useShortlist,
  useVenues,
} from '@/hooks/use-level-3';
import { useNotify } from '@/hooks/use-notify';
import {
  type Allocation,
  type AllocationStrategy,
  type AutoAllocateResult,
  REASON_MAX,
} from '@/types/level-3';

import {
  describeLevel3Failure,
  formatDay,
  formatInstant,
  type Level3Failure,
  STRATEGY_OPTIONS,
  validateReason,
} from '../level-3-model';
import { VenueSlotFields } from './VenueSlotFields';

import styles from '../Level3.module.css';

/** Allocates every shortlisted student without a venue, by the chosen strategy. */
export function AutoAllocateDialog({ examId, onClose }: { examId: string; onClose: () => void }) {
  const auto = useAutoAllocate(examId);
  const venues = useVenues(examId);
  const [strategy, setStrategy] = useState<AllocationStrategy>('LOCATION');
  const [venueIds, setVenueIds] = useState<string[]>([]);
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [result, setResult] = useState<AutoAllocateResult | null>(null);

  const run = () => {
    setFailure(null);
    auto.mutate(
      { examId, allocationStrategy: strategy, studentIds: [], venueIds },
      {
        onSuccess: setResult,
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'allocate'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={auto.isPending}
      title="Allocate students automatically"
      description="Every shortlisted student without a venue is placed in a slot with free capacity, best Level 2 rank first."
      footer={
        result ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={auto.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button loading={auto.isPending} onClick={run}>
              Allocate students
            </Button>
          </>
        )
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      {result ? (
        <Alert
          status={result.failed > 0 || result.pendingAllocation > 0 ? 'warning' : 'success'}
          title="Allocation finished"
        >
          {result.allocated} allocated, {result.pendingAllocation} still waiting for a free slot,{' '}
          {result.failed} failed.
        </Alert>
      ) : (
        <div className={styles.column}>
          <Select
            label="Strategy"
            options={STRATEGY_OPTIONS.map((option) => ({
              value: option.value,
              label: `${option.label} — ${option.hint}`,
            }))}
            value={strategy}
            onChange={(value) => {
              setStrategy(
                STRATEGY_OPTIONS.find((known) => known.value === value)?.value ?? 'LOCATION',
              );
            }}
          />
          <MultiSelect
            label="Venues"
            options={(venues.data ?? [])
              .filter((venue) => venue.status === 'ACTIVE')
              .map((venue) => ({ value: venue.id, label: `${venue.name} (${venue.city})` }))}
            value={venueIds}
            placeholder="All active venues"
            helperText="Leave empty to use every active venue."
            onChange={setVenueIds}
          />
        </div>
      )}
    </Modal>
  );
}

/** Places one shortlisted student in a chosen venue and slot. */
export function ManualAllocateDialog({ examId, onClose }: { examId: string; onClose: () => void }) {
  const allocate = useAllocate(examId);
  const notify = useNotify();
  const waiting = useShortlist({
    examId,
    search: '',
    city: '',
    status: 'SHORTLISTED',
    qualification: null,
    page: 1,
    pageSize: 100,
  });
  const [studentId, setStudentId] = useState<string | null>(null);
  const [place, setPlace] = useState<{ venueId: string | null; slotId: string | null }>({
    venueId: null,
    slotId: null,
  });
  const [errors, setErrors] = useState<{ studentId?: string; venueId?: string; slotId?: string }>(
    {},
  );
  const [failure, setFailure] = useState<Level3Failure | null>(null);

  const submit = () => {
    const found = {
      studentId: studentId ? undefined : 'Choose a student.',
      venueId: place.venueId ? undefined : 'Choose a venue.',
      slotId: place.slotId ? undefined : 'Choose a slot.',
    };
    setErrors(found);
    if (!studentId || !place.venueId || !place.slotId) return;
    setFailure(null);
    allocate.mutate(
      { examId, studentId, venueId: place.venueId, slotId: place.slotId },
      {
        onSuccess: () => {
          notify.success('The student was allocated.');
          onClose();
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'allocate'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={allocate.isPending}
      title="Allocate a student"
      description="Shortlisted students without a venue. Capacity is checked when you save."
      footer={
        <>
          <Button variant="secondary" disabled={allocate.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={allocate.isPending} onClick={submit}>
            Allocate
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
          label="Student"
          required
          options={(waiting.data?.items ?? [])
            .filter((item) => item.rollNumber === null)
            .map((item) => ({
              value: item.studentId,
              label: `${item.studentName}${item.level2Rank ? ` (rank ${String(item.level2Rank)})` : ''}`,
            }))}
          value={studentId}
          placeholder="Choose a student"
          error={errors.studentId}
          onChange={setStudentId}
        />
        <VenueSlotFields
          examId={examId}
          venueId={place.venueId}
          slotId={place.slotId}
          errors={errors}
          onChange={setPlace}
        />
      </div>
    </Modal>
  );
}

/** Moves an allocated student. The reason and the previous placement are kept in the history. */
export function ReallocateDialog({
  examId,
  allocation,
  onClose,
}: {
  examId: string;
  allocation: Allocation;
  onClose: () => void;
}) {
  const reallocate = useReallocate(examId);
  const notify = useNotify();
  const [place, setPlace] = useState<{ venueId: string | null; slotId: string | null }>({
    venueId: null,
    slotId: null,
  });
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ venueId?: string; slotId?: string; reason?: string }>({});
  const [failure, setFailure] = useState<Level3Failure | null>(null);

  const submit = () => {
    const found = {
      venueId: place.venueId ? undefined : 'Choose a venue.',
      slotId: place.slotId ? undefined : 'Choose a slot.',
      reason: validateReason(reason),
    };
    setErrors(found);
    if (!place.venueId || !place.slotId || found.reason) return;
    setFailure(null);
    reallocate.mutate(
      {
        allocationId: allocation.id,
        values: { venueId: place.venueId, slotId: place.slotId, reason: reason.trim() },
      },
      {
        onSuccess: () => {
          notify.success('The student was moved. They and their school are notified.');
          onClose();
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'allocate'));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={reallocate.isPending}
      title={`Reallocate ${allocation.studentName}`}
      description={`Now at ${allocation.venueName} on ${formatDay(allocation.examDate)}. Their attendance confirmation resets and an issued admit card is replaced.`}
      footer={
        <>
          <Button variant="secondary" disabled={reallocate.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={reallocate.isPending} onClick={submit}>
            Reallocate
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
        <VenueSlotFields
          examId={examId}
          venueId={place.venueId}
          slotId={place.slotId}
          errors={errors}
          onChange={setPlace}
        />
        <Textarea
          label="Reason"
          required
          showCounter
          maxLength={REASON_MAX}
          value={reason}
          error={errors.reason}
          onChange={(event) => {
            setReason(event.target.value);
            setErrors((current) => ({ ...current, reason: undefined }));
          }}
        />
      </div>
    </Modal>
  );
}

/** Every earlier placement of one student. */
export function HistoryDialog({
  examId,
  allocation,
  onClose,
}: {
  examId: string;
  allocation: Allocation;
  onClose: () => void;
}) {
  const history = useAllocationHistory(examId, allocation.id);
  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={`History of ${allocation.studentName}`}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {history.isPending && <p className={styles.muted}>Loading…</p>}
      {history.isError && (
        <Alert status="error" title="We couldn't load the history">
          {describeLevel3Failure(history.error, 'load').message}
        </Alert>
      )}
      {history.data?.length === 0 && (
        <p className={styles.muted}>No changes since the allocation.</p>
      )}
      <ul className={styles.list} aria-label="Allocation history">
        {history.data?.map((entry) => (
          <li key={entry.changedAt + (entry.newSlot ?? '')} className={styles.stack}>
            <span className={styles.name}>
              {entry.previousVenue ?? '—'} ({entry.previousSlot ?? '—'}) → {entry.newVenue ?? '—'} (
              {entry.newSlot ?? '—'})
            </span>
            <span className={styles.muted}>
              {formatInstant(entry.changedAt)}
              {entry.changedBy ? ` · ${entry.changedBy}` : ''}
              {entry.reason ? ` · ${entry.reason}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

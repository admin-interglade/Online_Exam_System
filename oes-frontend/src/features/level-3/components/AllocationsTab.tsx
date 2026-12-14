import { useMemo, useState } from 'react';
import { MapPin, Search, UserPlus, Wand2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useAllocations, useCancelAllocation, useSlots, useVenues } from '@/hooks/use-level-3';
import { useNotify } from '@/hooks/use-notify';
import {
  type AdmitCardStatus,
  type Allocation,
  type AllocationQuery,
  type AttendanceStatus,
} from '@/types/level-3';

import { LEVEL_3_MANAGE } from '../access';
import {
  ATTENDANCE_OPTIONS,
  ATTENDANCE_TEXT,
  CARD_OPTIONS,
  CARD_TEXT,
  describeLevel3Failure,
  formatDay,
  formatInstant,
  formatTimeRange,
  PAGE_SIZE_OPTIONS,
} from '../level-3-model';
import {
  AutoAllocateDialog,
  HistoryDialog,
  ManualAllocateDialog,
  ReallocateDialog,
} from './AllocateDialogs';
import { ReasonDialog } from './ReasonDialog';

import styles from '../Level3.module.css';

/** Who sits where. Capacity and uniqueness are enforced by the server, in a transaction. */
export function AllocationsTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_MANAGE);
  const venues = useVenues(examId);
  const cancel = useCancelAllocation(examId);
  const notify = useNotify();
  const [filters, setFilters] = useState<{
    venueId: string | null;
    slotId: string | null;
    attendanceStatus: AttendanceStatus | null;
    admitCardStatus: AdmitCardStatus | null;
    page: number;
    pageSize: number;
  }>({
    venueId: null,
    slotId: null,
    attendanceStatus: null,
    admitCardStatus: null,
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const query = useMemo<AllocationQuery>(
    () => ({ examId, search, ...filters }),
    [examId, search, filters],
  );
  const list = useAllocations(query);
  const slots = useSlots(examId, filters.venueId);
  const [dialog, setDialog] = useState<
    | { kind: 'auto' }
    | { kind: 'manual' }
    | { kind: 'move' | 'cancel' | 'history'; allocation: Allocation }
    | null
  >(null);
  const close = () => {
    setDialog(null);
  };
  const change = (patch: Partial<typeof filters>) => {
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  };

  const columns: DataTableColumn<Allocation>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.studentName}</span>
          <span className={styles.muted}>{item.schoolName ?? item.city ?? ''}</span>
        </span>
      ),
    },
    { id: 'roll', header: 'Roll number', cell: (item) => item.rollNumber },
    { id: 'venue', header: 'Venue', cell: (item) => item.venueName },
    {
      id: 'slot',
      header: 'Date and slot',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{formatDay(item.examDate)}</span>
          <span className={styles.muted}>{formatTimeRange(item.startTime, item.endTime)}</span>
        </span>
      ),
    },
    {
      id: 'attendance',
      header: 'Attendance',
      cell: (item) => (
        <span className={styles.stack}>
          <Badge tone={ATTENDANCE_TEXT[item.attendanceStatus].tone} dot>
            {ATTENDANCE_TEXT[item.attendanceStatus].label}
          </Badge>
          {item.confirmedAt && (
            <span className={styles.muted}>{formatInstant(item.confirmedAt)}</span>
          )}
        </span>
      ),
    },
    {
      id: 'card',
      header: 'Admit card',
      cell: (item) =>
        item.admitCardStatus ? (
          <Badge tone={CARD_TEXT[item.admitCardStatus].tone} dot>
            {CARD_TEXT[item.admitCardStatus].label}
          </Badge>
        ) : (
          '—'
        ),
    },
  ];

  const summary = list.data?.summary;
  return (
    <div className={styles.section}>
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<Wand2 aria-hidden="true" />}
            onClick={() => {
              setDialog({ kind: 'auto' });
            }}
          >
            Allocate automatically
          </Button>
          <Button
            variant="secondary"
            leadingIcon={<UserPlus aria-hidden="true" />}
            onClick={() => {
              setDialog({ kind: 'manual' });
            }}
          >
            Allocate a student
          </Button>
        </div>
      )}
      {summary && (
        <div className={styles.stats}>
          <StatCard label="Allocated" value={summary.allocated} tone="success" />
          <StatCard label="Waiting for a venue" value={summary.unallocated} />
          <StatCard label="Attendance confirmed" value={summary.confirmed} />
        </div>
      )}
      <DataTable
        caption="Level 3 allocations"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(item) => item.id}
        getRowLabel={(item) => item.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeLevel3Failure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={(item) => [
          {
            id: 'history',
            label: 'View history',
            onSelect: () => {
              setDialog({ kind: 'history', allocation: item });
            },
          },
          ...(manage && item.allocationStatus === 'ACTIVE'
            ? [
                {
                  id: 'move',
                  label: 'Reallocate',
                  onSelect: () => {
                    setDialog({ kind: 'move', allocation: item });
                  },
                },
                {
                  id: 'cancel',
                  label: 'Cancel allocation',
                  onSelect: () => {
                    setDialog({ kind: 'cancel', allocation: item });
                  },
                },
              ]
            : []),
        ]}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Name or roll number"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Venue"
              options={(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name }))}
              value={filters.venueId}
              placeholder="All venues"
              clearable
              onChange={(value) => {
                change({ venueId: value, slotId: null });
              }}
            />
            <Select
              label="Slot"
              options={(slots.data ?? []).map((slot) => ({
                value: slot.id,
                label: `${formatDay(slot.examDate)} ${formatTimeRange(slot.startTime, slot.endTime)}`,
              }))}
              value={filters.slotId}
              placeholder={filters.venueId ? 'All slots' : 'Choose a venue first'}
              disabled={!filters.venueId}
              clearable
              onChange={(value) => {
                change({ slotId: value });
              }}
            />
            <Select
              label="Attendance"
              options={ATTENDANCE_OPTIONS}
              value={filters.attendanceStatus}
              placeholder="All"
              clearable
              onChange={(value) => {
                change({ attendanceStatus: value as AttendanceStatus | null });
              }}
            />
            <Select
              label="Admit card"
              options={CARD_OPTIONS}
              value={filters.admitCardStatus}
              placeholder="All"
              clearable
              onChange={(value) => {
                change({ admitCardStatus: value as AdmitCardStatus | null });
              }}
            />
          </div>
        }
        pagination={
          list.data
            ? {
                page: filters.page,
                pageSize: filters.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setFilters((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  change({ pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={MapPin}
            title="No allocations yet"
            description="Generate the shortlist, add venues and slots, then allocate the students."
          />
        }
      />
      {dialog?.kind === 'auto' && <AutoAllocateDialog examId={examId} onClose={close} />}
      {dialog?.kind === 'manual' && <ManualAllocateDialog examId={examId} onClose={close} />}
      {dialog?.kind === 'move' && (
        <ReallocateDialog examId={examId} allocation={dialog.allocation} onClose={close} />
      )}
      {dialog?.kind === 'history' && (
        <HistoryDialog examId={examId} allocation={dialog.allocation} onClose={close} />
      )}
      {dialog?.kind === 'cancel' && (
        <ReasonDialog
          title={`Cancel the allocation of ${dialog.allocation.studentName}?`}
          description="The student loses the venue and their admit card is cancelled. The reason is recorded in the audit log."
          confirmLabel="Cancel allocation"
          run={(reason) => cancel.mutateAsync({ allocationId: dialog.allocation.id, reason })}
          onDone={() => {
            notify.success('The allocation was cancelled.');
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

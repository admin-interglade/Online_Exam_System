import { useMemo, useState } from 'react';
import { Search, Users } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEventAssignments } from '@/hooks/use-exam-scheduling';
import {
  type AssignmentItem,
  type AssignmentQuery,
  type ExamEventDetail,
  type RegistrationStatus,
} from '@/types/exam-scheduling';

import { EXAM_SCHEDULING_MANAGE } from '../access';
import {
  formatDateTime,
  PAGE_SIZE_OPTIONS,
  REGISTRATION_STATUS_TEXT,
  slotName,
} from '../scheduling-model';
import { MoveDialog } from './MoveDialog';
import { SchoolFilter } from './SchoolFilter';

import styles from '../ExamScheduling.module.css';

const STATUS_OPTIONS = (Object.keys(REGISTRATION_STATUS_TEXT) as RegistrationStatus[]).map(
  (status) => ({ value: status, label: REGISTRATION_STATUS_TEXT[status].label }),
);

const VIA_TEXT = { ADMIN: 'Administrator', SCHOOL: 'School', STUDENT: 'The student' } as const;

/** Phases in which a registered student can still be moved to another slot. */
const MOVABLE: readonly string[] = ['SCHEDULED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'];

/**
 * Registration and slot-assignment records of the event, kept for history even after it was
 * cancelled. The backend scopes the rows to the caller (a school admin sees only their own
 * school's students), so the school filter is offered to central admins only.
 */
export function AssignmentsPanel({
  event,
  timeZone,
}: {
  event: ExamEventDetail;
  timeZone: string;
}) {
  const can = useAccess();
  const central = can(EXAM_SCHEDULING_MANAGE);
  const [filters, setFilters] = useState<AssignmentQuery>({
    q: '',
    slotId: null,
    status: null,
    schoolId: null,
    sort: { field: 'assignedAt', direction: 'desc' },
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText).trim();
  // The search text is applied after the pause in typing; the rest of the query is state.
  const query = useMemo<AssignmentQuery>(
    () => ({ ...filters, q: debounced }),
    [filters, debounced],
  );
  const [moving, setMoving] = useState<AssignmentItem | null>(null);
  const assignments = useEventAssignments(event.id, query);
  const filtered =
    query.q !== '' || query.slotId !== null || query.status !== null || query.schoolId !== null;
  const mayMove = central && event.allowedActions?.assign === true && MOVABLE.includes(event.phase);

  const change = (changes: Partial<AssignmentQuery>) => {
    setFilters((current) => ({ ...current, page: 1, ...changes }));
  };

  const columns: DataTableColumn<AssignmentItem>[] = [
    {
      id: 'studentName',
      header: 'Student',
      sortable: true,
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.student.fullName}</span>
          <span className={styles.muted}>
            {item.student.grade !== null ? `Grade ${String(item.student.grade)} · ` : ''}
            {item.student.id}
          </span>
        </span>
      ),
    },
    { id: 'school', header: 'School', cell: (item) => item.school?.name ?? '—' },
    {
      id: 'slot',
      header: 'Slot',
      cell: (item) =>
        item.slot ? (
          <span className={styles.stack}>
            <span>{slotName(item.slot, timeZone)}</span>
            <span className={styles.muted}>{formatDateTime(item.slot.startsAt, timeZone)}</span>
          </span>
        ) : (
          'No slot yet'
        ),
    },
    {
      id: 'status',
      header: 'Registration',
      cell: (item) => (
        <span className={styles.stack}>
          <Badge tone={REGISTRATION_STATUS_TEXT[item.status].tone} dot>
            {REGISTRATION_STATUS_TEXT[item.status].label}
          </Badge>
          <span className={styles.muted}>{item.reference}</span>
        </span>
      ),
    },
    {
      id: 'assignedAt',
      header: 'Assigned',
      sortable: true,
      cell: (item) => (
        <span className={styles.stack}>
          <span>{formatDateTime(item.assignedAt, timeZone)}</span>
          {item.assignedVia && (
            <span className={styles.muted}>By {VIA_TEXT[item.assignedVia]}</span>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <DataTable
        caption="Registrations and slot assignments"
        hideCaption
        columns={columns}
        rows={[...(assignments.data?.items ?? [])]}
        getRowId={(item) => item.registrationId}
        getRowLabel={(item) => item.student.fullName}
        loading={assignments.isPending || (assignments.isPlaceholderData && assignments.isFetching)}
        error={
          assignments.isError
            ? assignments.error.kind === 'forbidden'
              ? 'You do not have permission to view these registrations.'
              : 'The registrations could not be loaded.'
            : false
        }
        onRetry={() => void assignments.refetch()}
        sort={{ columnId: query.sort.field, direction: query.sort.direction }}
        onSortChange={(next) => {
          change({
            sort: next
              ? {
                  field: next.columnId === 'studentName' ? 'studentName' : 'assignedAt',
                  direction: next.direction,
                }
              : { field: 'assignedAt', direction: 'desc' },
          });
        }}
        showColumnToggle={false}
        rowActions={
          mayMove
            ? (item) =>
                item.slot && item.status !== 'CANCELLED'
                  ? [
                      {
                        id: 'move',
                        label: 'Move to another slot',
                        onSelect: () => {
                          setMoving(item);
                        },
                      },
                    ]
                  : []
            : undefined
        }
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Student name"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(input) => {
                setSearchText(input.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Slot"
              options={event.slots.map((slot) => ({
                value: slot.id,
                label: slotName(slot, timeZone),
              }))}
              value={query.slotId}
              placeholder="All slots"
              clearable
              onChange={(value) => {
                change({ slotId: value });
              }}
            />
            <Select
              label="Registration status"
              options={STATUS_OPTIONS}
              value={query.status}
              placeholder="All statuses"
              clearable
              onChange={(value) => {
                change({ status: value as RegistrationStatus | null });
              }}
            />
            {central && (
              <SchoolFilter
                value={query.schoolId}
                onChange={(value) => {
                  change({ schoolId: value });
                }}
              />
            )}
          </div>
        }
        pagination={
          assignments.data
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: assignments.data.page.totalItems,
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
            icon={Users}
            title={filtered ? 'No registrations match' : 'No registrations yet'}
            description={
              filtered
                ? 'Try different filters.'
                : 'Students appear here once they are assigned to a slot or register for the event.'
            }
          />
        }
      />
      {moving && (
        <MoveDialog
          event={event}
          item={moving}
          timeZone={timeZone}
          onClose={() => {
            setMoving(null);
          }}
        />
      )}
    </div>
  );
}

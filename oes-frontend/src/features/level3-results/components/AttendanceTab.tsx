import { useMemo, useState } from 'react';
import { Lock, ScanLine, Search, Users } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useAttendanceStudents,
  useAttendanceSummary,
  useFinalizeAttendance,
  useMarkAttendance,
} from '@/hooks/use-level3-results';
import {
  type AttendanceQuery,
  type AttendanceRow,
  type AttendanceStatus,
} from '@/types/level3-results';

import { LEVEL_3_RESULTS_CORRECT, LEVEL_3_RESULTS_MANAGE } from '../access';
import {
  ATTENDANCE_OPTIONS,
  ATTENDANCE_TEXT,
  describeResultsFailure,
  formatDay,
  formatInstant,
  METHOD_TEXT,
  PAGE_SIZE_OPTIONS,
  type ResultsFailure,
} from '../level3-results-model';
import { ConfirmDialog } from './ConfirmDialog';
import { Feedback } from './Feedback';
import { ReasonDialog } from './ReasonDialog';
import { ScannerDialog } from './ScannerDialog';
import { type Scope, ScopeFilter } from './ScopeFilter';

import styles from '../Level3Results.module.css';

type Dialog =
  | { kind: 'scan' }
  | { kind: 'finalize' }
  | { kind: 'mark'; row: AttendanceRow; status: 'PRESENT' | 'ABSENT' };

/**
 * Attendance on exam day: a live summary, QR check-in, manual marking with a reason, and
 * finalizing. Finalized attendance is locked; only the correction permission can change it.
 */
export function AttendanceTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_RESULTS_MANAGE);
  const correct = can(LEVEL_3_RESULTS_CORRECT);
  const [scope, setScope] = useState<Scope>({ venueId: null, slotId: null });
  const [filters, setFilters] = useState<{
    status: AttendanceStatus | null;
    page: number;
    pageSize: number;
  }>({ status: null, page: 1, pageSize: PAGE_SIZE_OPTIONS[0] });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const query = useMemo<AttendanceQuery>(
    () => ({ examId, ...scope, search, ...filters }),
    [examId, scope, search, filters],
  );
  const summary = useAttendanceSummary(examId, scope.venueId, scope.slotId);
  const list = useAttendanceStudents(query);
  const mark = useMarkAttendance(examId);
  const finalize = useFinalizeAttendance(examId);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const stats = summary.data;
  const finalized = stats?.finalized ?? false;

  const columns: DataTableColumn<AttendanceRow>[] = [
    { id: 'roll', header: 'Roll number', hideable: false, cell: (row) => row.rollNumber },
    {
      id: 'student',
      header: 'Student',
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.name}>{row.studentName}</span>
          <span className={styles.muted}>{row.schoolName ?? ''}</span>
        </span>
      ),
    },
    { id: 'venue', header: 'Venue', cell: (row) => row.venueName ?? '—' },
    {
      id: 'slot',
      header: 'Slot',
      cell: (row) =>
        row.startTime && row.endTime
          ? `${formatDay(row.examDate)} ${row.startTime}–${row.endTime}`
          : '—',
    },
    {
      id: 'status',
      header: 'Attendance',
      cell: (row) => (
        <Badge tone={ATTENDANCE_TEXT[row.attendanceStatus].tone} dot>
          {ATTENDANCE_TEXT[row.attendanceStatus].label}
        </Badge>
      ),
    },
    { id: 'checkin', header: 'Check-in', cell: (row) => formatInstant(row.checkInTime) },
    { id: 'method', header: 'Method', cell: (row) => (row.method ? METHOD_TEXT[row.method] : '—') },
  ];

  const rowActions = (row: AttendanceRow) => {
    if (!manage || row.attendanceStatus === 'CANCELLED') return [];
    if ((row.finalized || finalized) && !correct) return [];
    return [
      ...(row.attendanceStatus === 'PRESENT'
        ? []
        : [
            {
              id: 'present',
              label: 'Mark present',
              onSelect: () => {
                setDialog({ kind: 'mark', row, status: 'PRESENT' as const });
              },
            },
          ]),
      ...(row.attendanceStatus === 'ABSENT'
        ? []
        : [
            {
              id: 'absent',
              label: 'Mark absent',
              onSelect: () => {
                setDialog({ kind: 'mark', row, status: 'ABSENT' as const });
              },
            },
          ]),
    ];
  };

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      <div className={styles.grid}>
        <StatCard label="Allocated" value={stats?.totalAllocated ?? '—'} />
        <StatCard label="Present" value={stats?.present ?? '—'} tone="success" />
        <StatCard label="Absent" value={stats?.absent ?? '—'} tone="danger" />
        <StatCard label="Pending" value={stats?.pending ?? '—'} tone="warning" />
        <StatCard
          label="Attendance"
          value={stats ? `${String(stats.attendancePercentage)}%` : '—'}
          hint={finalized ? 'Finalized' : undefined}
        />
      </div>
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<ScanLine aria-hidden="true" />}
            disabled={!scope.slotId || finalized}
            onClick={() => {
              setDialog({ kind: 'scan' });
            }}
          >
            Scan admit cards
          </Button>
          <Button
            variant="secondary"
            leadingIcon={<Lock aria-hidden="true" />}
            disabled={finalized}
            onClick={() => {
              setDialog({ kind: 'finalize' });
            }}
          >
            Finalize attendance
          </Button>
          {!scope.slotId && <span className={styles.muted}>Choose a venue and slot to scan.</span>}
        </div>
      )}
      <DataTable
        caption="Level 3 attendance"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(row) => row.allocationId}
        getRowLabel={(row) => row.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeResultsFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={rowActions}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Roll number, name or application number"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <ScopeFilter
              examId={examId}
              scope={scope}
              onChange={(next) => {
                setScope(next);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Status"
              options={ATTENDANCE_OPTIONS}
              value={filters.status}
              placeholder="All"
              clearable
              onChange={(value) => {
                setFilters((current) => ({
                  ...current,
                  page: 1,
                  status: value as AttendanceStatus | null,
                }));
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
                  setFilters((current) => ({ ...current, page: 1, pageSize: next }));
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Users}
            title="No students found"
            description="Students appear here once they are allocated to a venue and slot."
          />
        }
      />
      {dialog?.kind === 'scan' && scope.slotId && (
        <ScannerDialog
          examId={examId}
          slotId={scope.slotId}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'mark' && (
        <ReasonDialog
          title={dialog.status === 'PRESENT' ? 'Mark present' : 'Mark absent'}
          description={`${dialog.row.studentName} (${dialog.row.rollNumber}). The reason is kept in the audit log.`}
          confirmLabel={dialog.status === 'PRESENT' ? 'Mark present' : 'Mark absent'}
          action="attendance"
          danger={dialog.status === 'ABSENT'}
          run={(reason) =>
            mark.mutateAsync({
              allocationId: dialog.row.allocationId,
              status: dialog.status,
              reason,
            })
          }
          onDone={() => {
            setFailure(null);
            setNotice(`${dialog.row.studentName} was marked ${dialog.status.toLowerCase()}.`);
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'finalize' && (
        <ConfirmDialog
          title="Finalize attendance"
          description="Students still pending are handled by the exam's policy and attendance is locked from normal edits. Only an administrator with the correction permission can change it afterwards."
          confirmLabel="Finalize"
          action="finalize"
          run={() =>
            finalize
              .mutateAsync({ venueId: scope.venueId, slotId: scope.slotId })
              .then((result) => {
                setFailure(null);
                setNotice(
                  `Attendance finalized for ${String(result.finalizedCount)} students. ${String(result.markedAbsent)} pending students were marked absent.`,
                );
              })
          }
          onDone={() => undefined}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

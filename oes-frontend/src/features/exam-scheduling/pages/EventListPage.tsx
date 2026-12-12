import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CalendarClock, Plus, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { type DateRange } from '@/components/inputs/date-range';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useExamEvents, useSchedulingOptions } from '@/hooks/use-exam-scheduling';
import { type EventPhase, type ExamEvent, type ExamEventQuery } from '@/types/exam-scheduling';
import { zonedDay } from '@/utils/zoned-time';

import { EXAM_SCHEDULING_ASSIGN, EXAM_SCHEDULING_MANAGE, EXAM_SCHEDULING_PATHS } from '../access';
import { PhaseBadge } from '../components/PhaseBadge';
import {
  DEFAULT_QUERY,
  formatCount,
  formatDateTime,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  PHASE_OPTIONS,
  readQuery,
  REGISTRATION_STATE_TEXT,
  toSortField,
  writeQuery,
} from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

/** The route state that asks the details page to open a dialog straight away. */
export interface OpenDialogState {
  open: 'reschedule' | 'cancel';
}

const addDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Every exam event the caller may see, with search, filters, sort and page kept in the URL.
 * Counts, phases and the allowed actions are the backend's; school admins see no drafts.
 */
export function EventListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const can = useAccess();
  const options = useSchedulingOptions();
  const timeZone = options.data?.timeZone ?? null;
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const events = useExamEvents(query, timeZone);
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);
  const mayManage = can(EXAM_SCHEDULING_MANAGE);
  const mayAssign = can(EXAM_SCHEDULING_ASSIGN);

  const update = (changes: Partial<ExamEventQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const filtered = hasFilters(query);
  const clear = () => {
    setSearchText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const range: DateRange | null =
    query.from && query.to ? { from: query.from, to: query.to } : null;
  const today = timeZone ? zonedDay(new Date().toISOString(), timeZone) : null;
  const presets = today
    ? [
        { id: 'next-30', label: 'Next 30 days', range: { from: today, to: addDays(today, 30) } },
        { id: 'last-30', label: 'Last 30 days', range: { from: addDays(today, -30), to: today } },
      ]
    : [];

  const createButton = mayManage ? (
    <Button
      leadingIcon={<Plus aria-hidden="true" />}
      onClick={() => void navigate(EXAM_SCHEDULING_PATHS.create)}
    >
      Create exam event
    </Button>
  ) : undefined;

  const zone = timeZone ?? 'UTC';
  const columns: DataTableColumn<ExamEvent>[] = [
    {
      id: 'name',
      header: 'Event',
      sortable: true,
      hideable: false,
      cell: (event) => (
        <span className={styles.stack}>
          <Link to={EXAM_SCHEDULING_PATHS.detail(event.id)} className={styles.name}>
            {event.name}
          </Link>
          <span className={styles.muted}>{event.code}</span>
        </span>
      ),
    },
    {
      id: 'template',
      header: 'Template',
      cell: (event) =>
        event.templateVersion
          ? `${event.templateVersion.name} · Version ${String(event.templateVersion.version)}`
          : 'No template',
    },
    { id: 'category', header: 'Category', cell: (event) => event.category.name },
    { id: 'level', header: 'Level', cell: (event) => event.level.name },
    {
      id: 'startsAt',
      header: 'Exam window',
      sortable: true,
      cell: (event) => (
        <span className={styles.stack}>
          <span>{formatDateTime(event.startsAt, zone)}</span>
          <span className={styles.muted}>to {formatDateTime(event.endsAt, zone)}</span>
        </span>
      ),
    },
    {
      id: 'registrationClosesAt',
      header: 'Registration deadline',
      sortable: true,
      cell: (event) => (
        <span className={styles.stack}>
          <span>{formatDateTime(event.registrationClosesAt, zone)}</span>
          <span className={styles.muted}>{REGISTRATION_STATE_TEXT[event.registrationState]}</span>
        </span>
      ),
    },
    {
      id: 'slots',
      header: 'Slots and capacity',
      cell: (event) => (
        <span className={styles.stack}>
          <span>
            {formatCount(event.slotCount)} {event.slotCount === 1 ? 'slot' : 'slots'}
            {event.slotCount > 0 ? `, ${formatCount(event.availableSlotCount)} available` : ''}
          </span>
          <span className={styles.muted}>
            {formatCount(event.registeredCount)} registered of {formatCount(event.capacity)}
          </span>
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (event) => <PhaseBadge phase={event.phase} detail />,
    },
  ];

  /** Only what the backend allows for the row, and what this user's permissions cover. */
  const rowActions = (event: ExamEvent): DropdownItem[] => {
    const allowed = event.allowedActions;
    const open = (state?: OpenDialogState) => {
      void navigate(EXAM_SCHEDULING_PATHS.detail(event.id), state ? { state } : undefined);
    };
    return [
      { id: 'view', label: 'View', onSelect: () => open() },
      ...(mayManage && allowed?.edit
        ? [
            {
              id: 'edit',
              label: 'Edit',
              onSelect: () => void navigate(EXAM_SCHEDULING_PATHS.edit(event.id)),
            },
          ]
        : []),
      ...(mayManage && allowed?.reschedule
        ? [{ id: 'reschedule', label: 'Reschedule', onSelect: () => open({ open: 'reschedule' }) }]
        : []),
      ...(mayAssign && allowed?.assign
        ? [
            {
              id: 'assign',
              label: 'Assign students',
              onSelect: () => void navigate(EXAM_SCHEDULING_PATHS.assign(event.id)),
            },
          ]
        : []),
      ...(mayManage && allowed?.cancel
        ? [{ id: 'cancel', label: 'Cancel event', onSelect: () => open({ open: 'cancel' }) }]
        : []),
    ];
  };

  const header = (
    <PageHeader
      title="Exam scheduling"
      description="Schedule exam events with a window, a registration deadline and optional slots, then assign students or let them choose."
      actions={createButton}
    />
  );

  if (options.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="We couldn't load exam scheduling"
          message={
            options.error.kind === 'forbidden'
              ? 'You do not have permission to view exam events.'
              : 'Check your connection and try again.'
          }
          onRetry={() => void options.refetch()}
          retrying={options.isFetching}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      <DataTable
        caption="Exam events"
        hideCaption
        columns={columns}
        rows={[...(events.data?.items ?? [])]}
        getRowId={(event) => event.id}
        getRowLabel={(event) => event.name}
        loading={
          options.isPending || events.isPending || (events.isPlaceholderData && events.isFetching)
        }
        error={
          events.isError
            ? events.error.kind === 'forbidden'
              ? 'You do not have permission to view exam events.'
              : 'The exam events could not be loaded.'
            : false
        }
        onRetry={() => void events.refetch()}
        sort={{ columnId: query.sort.field, direction: query.sort.direction }}
        onSortChange={(next) => {
          update({
            sort: next
              ? { field: toSortField(next.columnId), direction: next.direction }
              : DEFAULT_QUERY.sort,
          });
        }}
        pagination={
          events.data
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: events.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  update({ page: next }, false);
                },
                onPageSizeChange: (next) => {
                  update({ pageSize: next });
                },
              }
            : undefined
        }
        rowActions={rowActions}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Event name or code"
                prefix={<Search aria-hidden="true" />}
                maxLength={100}
                value={searchText}
                onChange={(input) => {
                  setSearchText(input.target.value);
                }}
              />
              <Select
                label="Category"
                options={(options.data?.categories ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                value={query.categoryId}
                placeholder="All categories"
                clearable
                onChange={(value) => {
                  update({ categoryId: value });
                }}
              />
              <Select
                label="Level"
                options={(options.data?.levels ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                value={query.examLevelId}
                placeholder="All levels"
                clearable
                onChange={(value) => {
                  update({ examLevelId: value });
                }}
              />
              <Select
                label="Status"
                options={PHASE_OPTIONS.filter(
                  (option) =>
                    options.data === undefined || options.data.phases.includes(option.value),
                )}
                value={query.phase}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ phase: value as EventPhase | null });
                }}
              />
              <DateRangeFilter
                label="Exam start date"
                value={range}
                presets={presets}
                disabled={timeZone === null}
                onChange={(next) => {
                  update({ from: next?.from ?? null, to: next?.to ?? null });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {events.data
                  ? `${events.data.page.totalItems.toLocaleString('en-IN')} ${events.data.page.totalItems === 1 ? 'event' : 'events'}${filtered ? ' match' : ''}`
                  : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clear}>
                  Clear search and filters
                </Button>
              )}
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No exam events match"
              description="Try another name, or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={CalendarClock}
              title="No exam events yet"
              description={
                mayManage
                  ? 'Create an event from a published exam template, set its window and registration deadline, then schedule it.'
                  : 'Scheduled exam events will appear here.'
              }
              action={createButton}
            />
          )
        }
      />
    </div>
  );
}

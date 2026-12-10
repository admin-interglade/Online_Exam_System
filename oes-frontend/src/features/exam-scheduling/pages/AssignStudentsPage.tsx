import { type ReactNode, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Search, Users } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Modal } from '@/components/modals/Modal';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useAssignStudents,
  useEligibleStudents,
  useExamEvent,
  useSchedulingOptions,
} from '@/hooks/use-exam-scheduling';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type EligibleStudent,
  type EligibleStudentQuery,
  type ExamEventDetail,
  type SchedulingOptions,
} from '@/types/exam-scheduling';

import { EXAM_SCHEDULING_MANAGE, EXAM_SCHEDULING_PATHS } from '../access';
import { FailureAlert } from '../components/FailureAlert';
import { PhaseBadge } from '../components/PhaseBadge';
import { SchoolFilter } from '../components/SchoolFilter';
import {
  assignmentRejections,
  describeSchedulingFailure,
  eligibilityText,
  formatCount,
  formatDateTime,
  formatWindow,
  plural,
  queuedText,
  REGISTRATION_STATE_TEXT,
  type SchedulingFailure,
  slotName,
} from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

const PAGE_SIZES = [20, 50] as const;

/** Why the controls are off, in the server's terms; null while assignment is possible. */
function blockedReason(event: ExamEventDetail): string | null {
  if (event.phase === 'CANCELLED')
    return 'This event was cancelled, so students can no longer be assigned.';
  if (event.allocationMode === 'SELF_SELECT') {
    return 'Students of this event choose their own slot, so administrators and schools cannot assign them.';
  }
  if (event.registrationState !== 'OPEN') {
    return `${REGISTRATION_STATE_TEXT[event.registrationState]}. Students can only be assigned while registration is open.`;
  }
  return null;
}

/**
 * Assign eligible students to a slot of an event (administrator or school assignment). The pool,
 * every eligibility reason and every capacity number come from the backend; a school admin only
 * ever receives their own school's students. The assignment is all or nothing: a rejection
 * explains each student and the selection stays so it can be corrected.
 */
export function AssignStudentsPage() {
  const eventId = useParams().eventId ?? '';
  const options = useSchedulingOptions();
  const event = useExamEvent(eventId);
  const back = (
    <Link to={EXAM_SCHEDULING_PATHS.detail(eventId)} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to the event
    </Link>
  );
  if (event.isError || options.isError) {
    const failed = event.isError ? event : options;
    const kind = failed.error?.kind;
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Assign students" />
        <ErrorState
          title={kind === 'notFound' ? 'Exam event not found' : "We couldn't load this event"}
          message={
            kind === 'forbidden'
              ? 'You do not have permission to assign students.'
              : kind === 'notFound'
                ? 'This event does not exist, or it is not available to you.'
                : 'Check your connection and try again.'
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void failed.refetch()
          }
          retrying={failed.isFetching}
        />
      </div>
    );
  }
  if (event.isPending || options.isPending) {
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Assign students" />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }
  return <Assign event={event.data} options={options.data} back={back} />;
}

function Assign({
  event,
  options,
  back,
}: {
  event: ExamEventDetail;
  options: SchedulingOptions;
  back: ReactNode;
}) {
  const { timeZone } = options;
  const can = useAccess();
  const notify = useNotify();
  const central = can(EXAM_SCHEDULING_MANAGE);
  const assign = useAssignStudents(event.id);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [filters, setFilters] = useState<EligibleStudentQuery>({
    q: '',
    schoolId: null,
    page: 1,
    pageSize: PAGE_SIZES[0],
  });
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText).trim();
  const query = useMemo<EligibleStudentQuery>(
    () => ({ ...filters, q: debounced }),
    [filters, debounced],
  );
  const [selected, setSelected] = useState<ReadonlyMap<string, EligibleStudent>>(new Map());
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const [rejections, setRejections] = useState<
    ReadonlyMap<string, { code: string | null; text: string }>
  >(new Map());
  const blocked = blockedReason(event);
  const students = useEligibleStudents(event.id, query, blocked === null);
  const slot = event.slots.find((item) => item.id === slotId) ?? null;
  const maxBatch = options.limits.maxAssignBatch;

  const toggle = (student: EligibleStudent, checked: boolean) => {
    setSelected((current) => {
      const next = new Map(current);
      if (checked) next.set(student.studentId, student);
      else next.delete(student.studentId);
      return next;
    });
    setRejections(new Map());
  };
  const rows = students.data?.items ?? [];
  const selectable = rows.filter((student) => student.eligibility.eligible);
  const allOnPage = selectable.length > 0 && selectable.every((s) => selected.has(s.studentId));

  const reasonFor = (code: string | null, text: string) =>
    code !== null ? eligibilityText(code) : text;

  const submit = () => {
    if (assign.isPending || slot === null || selected.size === 0) return;
    setFailure(null);
    setRejections(new Map());
    assign.mutate(
      { slotId: slot.id, studentIds: [...selected.keys()] },
      {
        onSuccess: (result) => {
          setConfirming(false);
          setSelected(new Map());
          notify.success(
            `${plural(result.assigned.length, 'student')} assigned to ${slotName(result.slot, timeZone)}. ${queuedText(
              result.notifications.students,
              result.notifications.schools,
            )}`,
            { title: 'Students assigned' },
          );
        },
        onError: (error) => {
          const apiError = normalizeApiError(error);
          setConfirming(false);
          setFailure(describeSchedulingFailure(apiError, 'assign'));
          setRejections(assignmentRejections(apiError));
        },
      },
    );
  };

  const columns: DataTableColumn<EligibleStudent>[] = [
    {
      id: 'select',
      header: 'Select',
      hideable: false,
      cell: (student) => (
        <Checkbox
          label={<span className="srOnly">Select {student.fullName}</span>}
          checked={selected.has(student.studentId)}
          disabled={!student.eligibility.eligible || blocked !== null}
          onChange={(input) => {
            toggle(student, input.target.checked);
          }}
        />
      ),
    },
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (student) => (
        <span className={styles.stack}>
          <span className={styles.name}>{student.fullName}</span>
          <span className={styles.muted}>{student.studentId}</span>
        </span>
      ),
    },
    {
      id: 'grade',
      header: 'Grade',
      cell: (student) => (student.grade === null ? '—' : String(student.grade)),
    },
    { id: 'school', header: 'School', cell: (student) => student.school?.name ?? '—' },
    {
      id: 'eligibility',
      header: 'Eligibility',
      cell: (student) => {
        const rejection = rejections.get(student.studentId);
        return (
          <span className={styles.stack}>
            <span>{eligibilityText(student.eligibility.reason)}</span>
            {rejection && (
              <span role="status" className={styles.muted}>
                Refused: {reasonFor(rejection.code, rejection.text)}
              </span>
            )}
          </span>
        );
      },
    },
  ];

  const rejectionItems = [...rejections.entries()].map(([id, reason]) => {
    const name = selected.get(id)?.fullName ?? 'A selected student';
    return `${name}: ${reasonFor(reason.code, reason.text)}`;
  });

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={`Assign students to ${event.name}`}
        description={
          <span className={styles.badges}>
            <PhaseBadge phase={event.phase} detail />
            <span className={styles.muted}>
              {formatWindow(event.startsAt, event.endsAt, timeZone)} ({timeZone})
            </span>
          </span>
        }
      />
      {blocked && (
        <Alert status="warning" title="Assignment is not available">
          {blocked}
        </Alert>
      )}
      {failure && <FailureAlert failure={failure} issues={rejectionItems} />}

      <Card as="section" title="1. Choose a slot">
        {event.slots.length === 0 ? (
          <Alert status="info" title="This event has no slots">
            Add a slot to the event before assigning students.
          </Alert>
        ) : (
          <div className={styles.form}>
            <Select
              label="Slot"
              required
              options={event.slots.map((item) => ({
                value: item.id,
                label: `${slotName(item, timeZone)} · ${formatDateTime(item.startsAt, timeZone)} · ${formatCount(item.remainingCapacity)} places left`,
                disabled: item.status !== 'OPEN',
              }))}
              value={slotId}
              placeholder="Choose a slot"
              disabled={blocked !== null}
              onChange={setSlotId}
            />
            {slot && (
              <dl className={styles.facts}>
                <div className={styles.fact}>
                  <dt>Slot time</dt>
                  <dd>{formatWindow(slot.startsAt, slot.endsAt, timeZone)}</dd>
                </div>
                <div className={styles.fact}>
                  <dt>Capacity</dt>
                  <dd>{formatCount(slot.capacity)}</dd>
                </div>
                <div className={styles.fact}>
                  <dt>Registered</dt>
                  <dd>{formatCount(slot.registeredCount)}</dd>
                </div>
                <div className={styles.fact}>
                  <dt>Places left</dt>
                  <dd>{formatCount(slot.remainingCapacity)}</dd>
                </div>
              </dl>
            )}
          </div>
        )}
      </Card>

      <Card as="section" title="2. Select students">
        <DataTable
          caption="Students of this event's category"
          hideCaption
          columns={columns}
          rows={rows}
          getRowId={(student) => student.studentId}
          getRowLabel={(student) => student.fullName}
          showColumnToggle={false}
          loading={
            blocked === null &&
            (students.isPending || (students.isPlaceholderData && students.isFetching))
          }
          error={
            students.isError
              ? students.error.kind === 'forbidden'
                ? 'You do not have permission to view these students.'
                : 'The students could not be loaded.'
              : false
          }
          onRetry={() => void students.refetch()}
          toolbar={
            <div className={styles.page}>
              <div className={styles.toolbar}>
                <TextInput
                  label="Search students"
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
                {central && (
                  <SchoolFilter
                    value={query.schoolId}
                    onChange={(value) => {
                      setFilters((current) => ({ ...current, schoolId: value, page: 1 }));
                    }}
                  />
                )}
              </div>
              <div className={styles.toolbarFooter}>
                <span role="status" className={styles.muted}>
                  {plural(selected.size, 'student')} selected
                  {selected.size > maxBatch
                    ? ` (at most ${formatCount(maxBatch)} per assignment)`
                    : ''}
                </span>
                <span className={styles.actions}>
                  <Button
                    variant="link"
                    disabled={selectable.length === 0 || blocked !== null}
                    onClick={() => {
                      setSelected((current) => {
                        const next = new Map(current);
                        selectable.forEach((student) => {
                          if (allOnPage) next.delete(student.studentId);
                          else next.set(student.studentId, student);
                        });
                        return next;
                      });
                    }}
                  >
                    {allOnPage ? 'Clear this page' : 'Select all eligible on this page'}
                  </Button>
                  {selected.size > 0 && (
                    <Button
                      variant="link"
                      onClick={() => {
                        setSelected(new Map());
                      }}
                    >
                      Clear selection
                    </Button>
                  )}
                </span>
              </div>
            </div>
          }
          pagination={
            students.data
              ? {
                  page: query.page,
                  pageSize: query.pageSize,
                  totalItems: students.data.page.totalItems,
                  pageSizeOptions: PAGE_SIZES,
                  onPageChange: (next) => {
                    setFilters((current) => ({ ...current, page: next }));
                  },
                  onPageSizeChange: (next) => {
                    setFilters((current) => ({ ...current, pageSize: next, page: 1 }));
                  },
                }
              : undefined
          }
          emptyState={
            <EmptyState
              icon={Users}
              title="No students found"
              description="No students of this event's category match your search."
            />
          }
        />
      </Card>

      {slot && selected.size > slot.remainingCapacity && (
        <Alert status="warning" title="More students than free places">
          You selected {plural(selected.size, 'student')}, and the slot had{' '}
          {plural(slot.remainingCapacity, 'place')} left when this page last loaded. The server
          decides: it refuses an assignment that does not fit.
        </Alert>
      )}

      <div className={styles.actions}>
        <Button
          disabled={
            blocked !== null || slot === null || selected.size === 0 || selected.size > maxBatch
          }
          onClick={() => {
            setConfirming(true);
          }}
        >
          Review assignment
        </Button>
        {slot === null && <span className={styles.note}>Choose a slot first.</span>}
      </div>

      {confirming && slot && (
        <Modal
          open
          size="md"
          onClose={() => {
            setConfirming(false);
          }}
          preventClose={assign.isPending}
          title="Confirm assignment"
          description="Nobody is assigned unless every selected student can be."
          footer={
            <>
              <Button
                variant="secondary"
                disabled={assign.isPending}
                onClick={() => {
                  setConfirming(false);
                }}
              >
                Back
              </Button>
              <Button loading={assign.isPending} onClick={submit}>
                Assign {plural(selected.size, 'student')}
              </Button>
            </>
          }
        >
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Event</dt>
              <dd>{event.name}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Slot</dt>
              <dd>
                {slotName(slot, timeZone)}, {formatWindow(slot.startsAt, slot.endsAt, timeZone)}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Students selected</dt>
              <dd>{formatCount(selected.size)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Places left in the slot</dt>
              <dd>
                {formatCount(slot.remainingCapacity)} of {formatCount(slot.capacity)}
              </dd>
            </div>
          </dl>
          <ul className={styles.rejections} aria-label="Selected students">
            {[...selected.values()].slice(0, 5).map((student) => (
              <li key={student.studentId}>{student.fullName}</li>
            ))}
            {selected.size > 5 && <li>and {formatCount(selected.size - 5)} more</li>}
          </ul>
        </Modal>
      )}
    </div>
  );
}

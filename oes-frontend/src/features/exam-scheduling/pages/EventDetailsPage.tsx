import { type ReactNode, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  MapPin,
  Pencil,
  SearchCheck,
  Trophy,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { EXAM_EVALUATION_PATHS, EXAM_EVALUATION_READ } from '@/features/exam-evaluation/access';
import { LEADERBOARD_PATHS } from '@/features/leaderboard/paths';
import { LEVEL_3_PATHS, LEVEL_3_READ } from '@/features/level-3/access';
import {
  LEVEL_ELIGIBILITY_PATHS,
  LEVEL_ELIGIBILITY_READ,
} from '@/features/level-eligibility/access';
import { LEVEL_3_RESULTS_PATHS } from '@/features/level3-results/access';
import { RESULT_REVIEW_READ } from '@/features/result-review/access';
import { RESULT_REVIEW_PATHS } from '@/features/result-review/paths';
import { useAccess } from '@/hooks/use-access';
import { useExamEvent, useSchedulingOptions } from '@/hooks/use-exam-scheduling';
import { type ExamEventDetail, type SchedulingOptions } from '@/types/exam-scheduling';

import { EXAM_SCHEDULING_ASSIGN, EXAM_SCHEDULING_MANAGE, EXAM_SCHEDULING_PATHS } from '../access';
import { AssignmentsPanel } from '../components/AssignmentsPanel';
import { CancelDialog } from '../components/CancelDialog';
import { HistoryPanel } from '../components/HistoryPanel';
import { PhaseBadge } from '../components/PhaseBadge';
import { RescheduleDialog } from '../components/RescheduleDialog';
import { ScheduleDialog } from '../components/ScheduleDialog';
import { SlotsPanel } from '../components/SlotsPanel';
import {
  ALLOCATION_LABEL,
  formatCount,
  formatDateTime,
  formatWindow,
  REGISTRATION_STATE_TEXT,
} from '../scheduling-model';
import { type OpenDialogState } from './EventListPage';

import styles from '../ExamScheduling.module.css';

type Dialog = 'schedule' | 'reschedule' | 'cancel' | null;
const TABS = ['overview', 'slots', 'assignments', 'history'] as const;
type Tab = (typeof TABS)[number];

function dialogFrom(state: unknown): Dialog {
  const open = typeof state === 'object' && state !== null ? (state as OpenDialogState).open : null;
  return open === 'reschedule' || open === 'cancel' ? open : null;
}

function Overview({ event, timeZone }: { event: ExamEventDetail; timeZone: string }) {
  const rows = [
    { label: 'Event ID', value: event.code },
    {
      label: 'Template',
      value: event.templateVersion
        ? `${event.templateVersion.name} · Version ${String(event.templateVersion.version)} (${event.templateVersion.templateType === 'ACTUAL' ? 'Actual exam' : 'Practice'})`
        : 'No template',
    },
    { label: 'Category', value: event.category.name },
    { label: 'Level', value: event.level.name },
    { label: 'Exam window', value: formatWindow(event.startsAt, event.endsAt, timeZone) },
    { label: 'Registration opens', value: formatDateTime(event.registrationOpensAt, timeZone) },
    { label: 'Registration deadline', value: formatDateTime(event.registrationClosesAt, timeZone) },
    { label: 'Registration', value: REGISTRATION_STATE_TEXT[event.registrationState] },
    { label: 'Slot allocation', value: ALLOCATION_LABEL[event.allocationMode] },
    {
      label: 'Duration',
      value: event.durationMinutes === null ? '—' : `${String(event.durationMinutes)} minutes`,
    },
    { label: 'Slots', value: formatCount(event.slotCount) },
    { label: 'Slot capacity', value: formatCount(event.capacity) },
    { label: 'Registered', value: formatCount(event.registeredCount) },
    { label: 'Assigned to a slot', value: formatCount(event.assignedCount) },
    { label: 'Created', value: formatDateTime(event.createdAt, timeZone) },
    { label: 'Last updated', value: formatDateTime(event.updatedAt, timeZone) },
  ];
  return (
    <dl className={styles.facts}>
      {rows.map((row) => (
        <div key={row.label} className={styles.fact}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One exam event: overview, slots, registrations and schedule history, with Schedule,
 * Reschedule, Cancel and Assign students as the backend and the user's permissions allow.
 */
export function EventDetailsPage() {
  const eventId = useParams().eventId ?? '';
  const options = useSchedulingOptions();
  const event = useExamEvent(eventId);
  const back = (
    <Link to={EXAM_SCHEDULING_PATHS.list} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to exam events
    </Link>
  );

  if (event.isError || options.isError) {
    const failed = event.isError ? event : options;
    const kind = failed.error?.kind;
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Exam event" />
        <ErrorState
          title={kind === 'notFound' ? 'Exam event not found' : "We couldn't load this exam event"}
          message={
            kind === 'forbidden'
              ? 'You do not have permission to view this event.'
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
        <PageHeader title="Exam event" />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }
  return <Details event={event.data} options={options.data} back={back} />;
}

function Details({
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
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab: Tab = TABS.find((item) => item === requested) ?? 'overview';
  const [dialog, setDialog] = useState<Dialog>(() => dialogFrom(location.state));
  const allowed = event.allowedActions;
  const manage = can(EXAM_SCHEDULING_MANAGE);
  const assign = can(EXAM_SCHEDULING_ASSIGN) && allowed?.assign === true;
  const evaluation =
    can(EXAM_EVALUATION_READ) && event.phase !== 'DRAFT' && event.phase !== 'CANCELLED';
  const resultReview =
    can(RESULT_REVIEW_READ) && event.phase !== 'DRAFT' && event.phase !== 'CANCELLED';
  const eligibility =
    can(LEVEL_ELIGIBILITY_READ) && event.phase !== 'DRAFT' && event.phase !== 'CANCELLED';
  const level3 =
    can(LEVEL_3_READ) &&
    event.level.sequence >= 3 &&
    event.phase !== 'DRAFT' &&
    event.phase !== 'CANCELLED';

  const actions = (
    <div className={styles.actions}>
      {manage && allowed?.edit && (
        <CtaLink
          to={EXAM_SCHEDULING_PATHS.edit(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<Pencil aria-hidden="true" />}
        >
          Edit
        </CtaLink>
      )}
      {manage && allowed?.schedule && (
        <Button
          onClick={() => {
            setDialog('schedule');
          }}
        >
          Schedule event
        </Button>
      )}
      {manage && allowed?.reschedule && (
        <Button
          variant="secondary"
          leadingIcon={<CalendarClock aria-hidden="true" />}
          onClick={() => {
            setDialog('reschedule');
          }}
        >
          Reschedule
        </Button>
      )}
      {eligibility && (
        <CtaLink
          to={LEVEL_ELIGIBILITY_PATHS.eligibility(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<Users aria-hidden="true" />}
        >
          Eligibility
        </CtaLink>
      )}
      {level3 && (
        <CtaLink
          to={LEVEL_3_PATHS.admin(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<MapPin aria-hidden="true" />}
        >
          Level 3
        </CtaLink>
      )}
      {level3 && (
        <CtaLink
          to={LEVEL_3_RESULTS_PATHS.admin(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<ClipboardList aria-hidden="true" />}
        >
          Level 3 results
        </CtaLink>
      )}
      {evaluation && (
        <CtaLink
          to={EXAM_EVALUATION_PATHS.evaluation(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<ClipboardCheck aria-hidden="true" />}
        >
          Evaluation
        </CtaLink>
      )}
      {resultReview && (
        <CtaLink
          to={RESULT_REVIEW_PATHS.review(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<SearchCheck aria-hidden="true" />}
        >
          Review results
        </CtaLink>
      )}
      {evaluation && (
        <CtaLink
          to={LEADERBOARD_PATHS.management(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<Trophy aria-hidden="true" />}
        >
          Leaderboard
        </CtaLink>
      )}
      {assign && (
        <CtaLink
          to={EXAM_SCHEDULING_PATHS.assign(event.id)}
          variant="secondary"
          size="md"
          leadingIcon={<UserPlus aria-hidden="true" />}
        >
          Assign students
        </CtaLink>
      )}
      {manage && allowed?.cancel && (
        <Button
          variant="danger"
          leadingIcon={<XCircle aria-hidden="true" />}
          onClick={() => {
            setDialog('cancel');
          }}
        >
          Cancel event
        </Button>
      )}
    </div>
  );

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={event.name}
        description={
          <span className={styles.badges}>
            <PhaseBadge phase={event.phase} detail />
            <span className={styles.muted}>{event.code}</span>
          </span>
        }
        actions={actions}
      />
      {event.phase === 'CANCELLED' && (
        <Alert status="error" title="This event was cancelled">
          {event.cancelledAt ? `Cancelled on ${formatDateTime(event.cancelledAt, timeZone)}. ` : ''}
          {event.cancelReason ? `Reason: ${event.cancelReason}. ` : ''}
          Registration and slot assignment are switched off. Existing registrations are kept below
          for the record.
        </Alert>
      )}
      <Card as="section" flush={false}>
        <Tabs
          aria-label="Exam event sections"
          value={tab}
          onChange={(next) => {
            setParams(next === 'overview' ? {} : { tab: next }, { replace: true });
          }}
          items={[
            {
              value: 'overview',
              label: 'Overview',
              content: tab === 'overview' ? <Overview event={event} timeZone={timeZone} /> : null,
            },
            {
              value: 'slots',
              label: `Slots (${String(event.slots.length)})`,
              content:
                tab === 'slots' ? (
                  <SlotsPanel
                    event={event}
                    timeZone={timeZone}
                    maxCapacity={options.limits.maxSlotCapacity}
                  />
                ) : null,
            },
            {
              value: 'assignments',
              label: 'Registrations',
              content:
                tab === 'assignments' ? (
                  <AssignmentsPanel event={event} timeZone={timeZone} />
                ) : null,
            },
            {
              value: 'history',
              label: 'Schedule history',
              content:
                tab === 'history' ? <HistoryPanel eventId={event.id} timeZone={timeZone} /> : null,
            },
          ]}
        />
      </Card>
      {dialog === 'schedule' && (
        <ScheduleDialog
          event={event}
          timeZone={timeZone}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'reschedule' && (
        <RescheduleDialog
          event={event}
          options={options}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === 'cancel' && (
        <CancelDialog
          event={event}
          timeZone={timeZone}
          maxReason={options.limits.maxReasonLength}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

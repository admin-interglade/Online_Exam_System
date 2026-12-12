import { type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Modal } from '@/components/modals/Modal';
import {
  describeSchedulingFailure,
  formatCount,
  type SchedulingFailure,
  SLOT_STATUS_TEXT,
} from '@/features/exam-scheduling/scheduling-model';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { useAccess } from '@/hooks/use-access';
import { useRegisterForSlot, useStudentExamEvent } from '@/hooks/use-student-exam-events';
import {
  type EventSlot,
  type RegistrationConfirmation,
  type StudentExamEventDetail,
} from '@/types/exam-scheduling';

import { STUDENT_EXAM_EVENT_PATHS, STUDENT_SLOT_SELECT } from '../access';
import {
  canChooseSlot,
  formatStudentDateTime,
  studentSlotName,
  studentState,
} from '../student-event-model';

import styles from '../StudentExamEvents.module.css';

const slotTime = (slot: { startsAt: string; endsAt: string }) =>
  `${formatStudentDateTime(slot.startsAt)} to ${formatStudentDateTime(slot.endsAt)}`;

/**
 * One exam event for the student: the schedule, where they stand and, when the event lets
 * students select, the slots to choose from. Looking at a slot reserves nothing: only the
 * confirmed booking does, and the backend refuses it if the slot filled up or the deadline passed.
 */
export function StudentEventPage() {
  const eventId = useParams().eventId ?? '';
  const event = useStudentExamEvent(eventId);
  const back = (
    <Link to={STUDENT_EXAM_EVENT_PATHS.list} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to the exam schedule
    </Link>
  );
  if (event.isError) {
    const kind = event.error.kind;
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Exam event" />
        <ErrorState
          title={kind === 'notFound' ? 'Exam not found' : "We couldn't load this exam"}
          message={
            kind === 'notFound'
              ? 'This exam does not exist, or it is not available to you.'
              : 'Check your connection and try again.'
          }
          onRetry={kind === 'notFound' ? undefined : () => void event.refetch()}
          retrying={event.isFetching}
        />
      </div>
    );
  }
  if (event.isPending) {
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Exam event" />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }
  return <EventView event={event.data} back={back} />;
}

function EventView({ event, back }: { event: StudentExamEventDetail; back: ReactNode }) {
  const can = useAccess();
  const register = useRegisterForSlot(event.id);
  const [choice, setChoice] = useState<EventSlot | null>(null);
  const [failure, setFailure] = useState<SchedulingFailure | null>(null);
  const [confirmation, setConfirmation] = useState<RegistrationConfirmation | null>(null);
  const state = studentState(event);
  const mine = event.myRegistration;
  const choosing = canChooseSlot(event) && can(STUDENT_SLOT_SELECT);

  const confirm = () => {
    if (choice === null || register.isPending) return;
    setFailure(null);
    register.mutate(choice.id, {
      onSuccess: (result) => {
        setConfirmation(result);
        setChoice(null);
      },
      onError: (error) => {
        // The page re-reads availability; the student picks again from the fresh slots.
        setFailure(describeSchedulingFailure(error, 'register'));
        setChoice(null);
      },
    });
  };

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={event.name}
        description={
          <span className={styles.badges}>
            <Badge tone={state.tone} dot>
              {state.label}
            </Badge>
            <span className={styles.muted}>
              {event.category.name} · {event.level.name}
            </span>
          </span>
        }
      />

      {confirmation && (
        <Alert status="success" title="Your slot is booked">
          The server confirmed your registration for {confirmation.eventName}:{' '}
          {studentSlotName(confirmation.slot)} on {slotTime(confirmation.slot)}. Your registration
          reference is <strong>{confirmation.reference}</strong>
          {confirmation.status === 'PENDING_PAYMENT'
            ? '. Complete the payment to confirm it.'
            : '.'}
        </Alert>
      )}
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <Alert
        status={state.tone === 'error' ? 'error' : state.tone === 'success' ? 'success' : 'info'}
        title={state.label}
      >
        {state.detail}
      </Alert>

      <Card as="section" title="Schedule">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Exam starts</dt>
            <dd>{formatStudentDateTime(event.startsAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Exam ends</dt>
            <dd>{formatStudentDateTime(event.endsAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Registration deadline</dt>
            <dd>{formatStudentDateTime(event.registrationClosesAt)}</dd>
          </div>
          {event.durationMinutes !== null && (
            <div className={styles.fact}>
              <dt>Duration</dt>
              <dd>{String(event.durationMinutes)} minutes</dd>
            </div>
          )}
          {mine && (
            <div className={styles.fact}>
              <dt>Registration reference</dt>
              <dd>{mine.reference}</dd>
            </div>
          )}
          {mine?.slot && (
            <div className={styles.fact}>
              <dt>Your slot</dt>
              <dd>
                {studentSlotName(mine.slot)}, {slotTime(mine.slot)}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      {mine !== null && mine.status !== 'CANCELLED' && event.phase !== 'CANCELLED' && (
        <p>
          <Link to={STUDENT_EXAM_START_PATHS.detail(event.id)}>
            Open the exam page to check your eligibility and start
          </Link>
        </p>
      )}

      {event.slots.length > 0 && event.allocationMode === 'SELF_SELECT' && (
        <Card
          as="section"
          title="Slots"
          description="Looking at a slot does not reserve a place. Your place is held only after you confirm."
        >
          <ul className={styles.slotGrid} aria-label="Slots">
            {event.slots.map((slot) => {
              const status = SLOT_STATUS_TEXT[slot.status];
              const mineHere = mine?.slot?.id === slot.id;
              const full = slot.status !== 'OPEN';
              return (
                <li
                  key={slot.id}
                  className={`${styles.slotCard} ${full ? styles.slotCardFull : ''} ${mineHere ? styles.slotCardSelected : ''}`}
                >
                  <span className={styles.name}>{studentSlotName(slot)}</span>
                  <span>{slotTime(slot)}</span>
                  <span className={styles.badges}>
                    <Badge tone={mineHere ? 'success' : status.tone} dot>
                      {mineHere ? 'Your slot' : status.label}
                    </Badge>
                    <span className={styles.muted}>
                      {slot.status === 'CANCELLED'
                        ? 'This slot was cancelled'
                        : `${formatCount(slot.remainingCapacity)} ${slot.remainingCapacity === 1 ? 'place' : 'places'} left`}
                    </span>
                  </span>
                  {choosing && (
                    <Button
                      variant="secondary"
                      disabled={full || register.isPending}
                      onClick={() => {
                        setChoice(slot);
                        setFailure(null);
                      }}
                    >
                      {full ? 'Not available' : `Choose ${studentSlotName(slot)}`}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {event.allocationMode === 'ADMIN_ASSIGNED' && mine === null && (
        <p className={styles.note}>
          Slots for this exam are assigned by your school or the administrators.
        </p>
      )}

      {choice && (
        <Modal
          open
          size="md"
          onClose={() => {
            setChoice(null);
          }}
          preventClose={register.isPending}
          title="Confirm your slot"
          description="Your place is held only once the server confirms it."
          footer={
            <>
              <Button
                variant="secondary"
                disabled={register.isPending}
                onClick={() => {
                  setChoice(null);
                }}
              >
                Back
              </Button>
              <Button loading={register.isPending} onClick={confirm}>
                Confirm this slot
              </Button>
            </>
          }
        >
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Exam</dt>
              <dd>{event.name}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Slot</dt>
              <dd>
                {studentSlotName(choice)}, {slotTime(choice)}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Registration deadline</dt>
              <dd>{formatStudentDateTime(event.registrationClosesAt)}</dd>
            </div>
          </dl>
        </Modal>
      )}
    </div>
  );
}

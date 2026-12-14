import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays, Play } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { CheckList } from '@/features/student-exam-start/components/CheckList';
import { serverOffsetMs } from '@/features/student-exam-start/exam-start-model';
import { STUDENT_EXAM_START_PATHS } from '@/features/student-exam-start/paths';
import { useLevelInvitation } from '@/hooks/use-level-eligibility';
import { type EligibleInvitation, type NotEligibleInvitation } from '@/types/level-eligibility';

import {
  EXAM_STATUS_TEXT,
  feeText,
  formatCountdown,
  formatWhen,
  formatWindow,
  notEligibleView,
  paymentNotice,
  startsInMs,
  startState,
} from '../level-model';

import styles from '../StudentLevel.module.css';

/** Re-render every second while a countdown is shown. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [active]);
  return now;
}

function NotEligible({
  invitation,
  levelName,
}: {
  invitation: NotEligibleInvitation;
  levelName: string;
}) {
  const view = notEligibleView(invitation, levelName);
  return (
    <Card as="section" aria-label="Eligibility" title={view.title}>
      <div className={styles.hero}>
        <p>{view.message}</p>
        {view.hint && <p className={styles.muted}>{view.hint}</p>}
      </div>
    </Card>
  );
}

function Eligible({ invitation }: { invitation: EligibleInvitation }) {
  const { exam, eligibility } = invitation;
  // How far the server clock is from this browser, learned once from the server's own instant.
  const [offset] = useState(() =>
    eligibility ? serverOffsetMs(eligibility.serverTime, Date.now()) : 0,
  );
  const counting = exam.status === 'SCHEDULED';
  const now = useNow(counting);
  const untilStart = counting ? formatCountdown(startsInMs(exam, now, offset)) : null;
  const status = EXAM_STATUS_TEXT[exam.status];
  const start = startState(invitation);
  const payment = paymentNotice(exam);
  const fee = feeText(exam);

  return (
    <>
      <Alert status="success" title={`Congratulations! You have qualified for ${exam.levelName}.`}>
        You are eligible for the exam below. Complete the system compatibility check before you
        start.
      </Alert>
      <Card
        as="section"
        aria-label="Exam"
        title={exam.name}
        actions={<Badge tone={status.tone}>{status.label}</Badge>}
      >
        <div className={styles.hero}>
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Level</dt>
              <dd>{exam.levelName}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Exam window</dt>
              <dd>{formatWindow(exam.startAt, exam.endAt)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Duration</dt>
              <dd>
                {exam.durationMinutes === null
                  ? 'Not set'
                  : `${String(exam.durationMinutes)} minutes`}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Mode</dt>
              <dd>{exam.mode === 'ONLINE' ? 'Online' : 'In person'}</dd>
            </div>
            {exam.slot && (
              <div className={styles.fact}>
                <dt>Your slot</dt>
                <dd>
                  {exam.slot.label ? `${exam.slot.label}: ` : ''}
                  {formatWindow(exam.slot.startsAt, exam.slot.endsAt)}
                </dd>
              </div>
            )}
            {fee && (
              <div className={styles.fact}>
                <dt>Fee</dt>
                <dd>{exam.feePaid ? 'Paid' : fee}</dd>
              </div>
            )}
            {invitation.expiresAt && (
              <div className={styles.fact}>
                <dt>Eligibility valid until</dt>
                <dd>{formatWhen(invitation.expiresAt)}</dd>
              </div>
            )}
          </dl>
          {untilStart && (
            <p aria-live="off">
              <span className={styles.muted}>Starts in </span>
              <span className={styles.countdown} data-testid="level-countdown">
                {untilStart}
              </span>
            </p>
          )}
          {payment && (
            <Alert status="warning" title="Payment required">
              {payment}
            </Alert>
          )}
          {exam.needsSlot && (
            <Alert status="info" title="Choose your slot">
              This exam runs in slots. Pick yours on the{' '}
              <Link to={STUDENT_EXAM_EVENT_PATHS.list}>exam schedule</Link> before you start.
            </Alert>
          )}
          <div className={styles.actions}>
            {start.canStart ? (
              <CtaLink
                to={STUDENT_EXAM_START_PATHS.detail(exam.examId)}
                size="md"
                leadingIcon={<Play aria-hidden="true" />}
              >
                Start {exam.levelName} exam
              </CtaLink>
            ) : (
              <Button disabled leadingIcon={<Play aria-hidden="true" />}>
                Start {exam.levelName} exam
              </Button>
            )}
            <CtaLink
              to={STUDENT_EXAM_START_PATHS.detail(exam.examId)}
              variant="secondary"
              size="md"
              leadingIcon={<CalendarDays aria-hidden="true" />}
            >
              Instructions and system check
            </CtaLink>
          </div>
          {start.reason && (
            <p className={styles.muted} role="status" data-testid="start-reason">
              {start.reason}
            </p>
          )}
        </div>
      </Card>
      {eligibility && (
        <Card as="section" aria-label="Eligibility checks" title="Before you can start">
          <CheckList checks={eligibility.checks} />
        </Card>
      )}
    </>
  );
}

/**
 * The invitation for one level: whether the student qualified, the exam and its schedule, the
 * server's eligibility checks and the Start button. It never assumes the exam's structure. The
 * start page repeats every check and the backend refuses an ineligible start whatever this
 * page shows.
 */
export function LevelInvitationPage({ level }: { level: number }) {
  const levelName = `Level ${String(level)}`;
  const query = useLevelInvitation(level);

  const header = (
    <PageHeader title={levelName} description={`Your invitation to the ${levelName} exam.`} />
  );

  if (query.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label={`Loading ${levelName}`}>
        {header}
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title={`We couldn't load your ${levelName} status`}
          message="Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  const invitation = query.data;
  return (
    <div className={styles.page}>
      <PageHeader
        title={levelName}
        description={`Your invitation to the ${levelName} exam.`}
        actions={invitation.eligible ? <Badge tone="success">Qualified</Badge> : undefined}
      />
      {invitation.eligible ? (
        <Eligible invitation={invitation} />
      ) : (
        <NotEligible invitation={invitation} levelName={levelName} />
      )}
    </div>
  );
}

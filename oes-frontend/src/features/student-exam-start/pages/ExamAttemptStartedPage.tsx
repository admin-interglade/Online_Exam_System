import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useExamInstructions } from '@/hooks/use-exam-start';
import { type StartedAttempt } from '@/types/exam-eligibility';

import { formatRemaining, remainingMs, serverOffsetMs } from '../exam-start-model';
import { STUDENT_EXAM_START_PATHS } from '../paths';

import styles from '../ExamStart.module.css';

interface AttemptView {
  attemptId: string;
  attemptNumber: number | null;
  startedAt: string;
  expiresAt: string;
  resumed: boolean;
  /** How far the server's clock is ahead of the browser's, learned from a server instant. */
  offsetMs: number;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** The attempt the exam page handed over after the server confirmed it, if this is that visit. */
function fromNavigation(state: unknown, attemptId: string): AttemptView | null {
  if (typeof state !== 'object' || state === null) return null;
  const { attempt, offsetMs } = state as { attempt?: Partial<StartedAttempt>; offsetMs?: unknown };
  if (!attempt || attempt.attemptId !== attemptId) return null;
  if (!isText(attempt.startedAt) || !isText(attempt.expiresAt)) return null;
  return {
    attemptId,
    attemptNumber: typeof attempt.attemptNumber === 'number' ? attempt.attemptNumber : null,
    startedAt: attempt.startedAt,
    expiresAt: attempt.expiresAt,
    resumed: attempt.resumed === true,
    offsetMs: typeof offsetMs === 'number' ? offsetMs : 0,
  };
}

/** Time left as the server counts it, refreshed every second. */
function useServerCountdown(expiresAt: string, offsetMs: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return formatRemaining(remainingMs(expiresAt, now, offsetMs));
}

/**
 * Shown after the server created (or returned) an attempt. There is no exam runner in this
 * version, so this page only confirms what the server recorded; it shows no questions.
 */
export function ExamAttemptStartedPage() {
  const { examId = '', attemptId = '' } = useParams();
  const location = useLocation();
  const navigated = fromNavigation(location.state, attemptId);
  // After a reload there is no navigation state: the running attempt is read from the server.
  const instructions = useExamInstructions(navigated ? '' : examId);

  const examLink = STUDENT_EXAM_START_PATHS.detail(examId);
  const back = (
    <Link to={examLink} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to the exam page
    </Link>
  );

  let view = navigated;
  if (view === null && instructions.data) {
    const existing = instructions.data.eligibility.attempt.existing;
    if (existing?.attemptId === attemptId) {
      view = {
        attemptId,
        attemptNumber: null,
        startedAt: existing.startedAt,
        expiresAt: existing.expiresAt,
        resumed: true,
        offsetMs: serverOffsetMs(
          instructions.data.eligibility.serverTime,
          instructions.dataUpdatedAt,
        ),
      };
    }
  }

  if (view === null) {
    if (instructions.isError) {
      return (
        <div className={styles.page}>
          {back}
          <PageHeader title="Exam attempt" />
          <ErrorState
            title="We couldn't load your attempt"
            message="Check your connection and try again."
            onRetry={() => void instructions.refetch()}
            retrying={instructions.isFetching}
          />
        </div>
      );
    }
    if (instructions.isPending) {
      return (
        <div className={styles.page} aria-busy="true" aria-label="Loading your attempt">
          {back}
          <PageHeader title="Exam attempt" />
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      );
    }
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Exam attempt" />
        <Alert status="warning" title="No running attempt found">
          We could not find a running attempt with this reference. If you already started this exam,
          open the exam page to resume it.
        </Alert>
        <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
      </div>
    );
  }

  return (
    <StartedView
      view={view}
      examName={instructions.data?.examName ?? null}
      examLink={examLink}
      back={back}
    />
  );
}

function StartedView({
  view,
  examName,
  examLink,
  back,
}: {
  view: AttemptView;
  examName: string | null;
  examLink: string;
  back: React.ReactNode;
}) {
  const remaining = useServerCountdown(view.expiresAt, view.offsetMs);
  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={examName ?? 'Exam attempt'}
        description={
          <span className={styles.badges}>
            <Badge tone="success" dot>
              {view.resumed ? 'Attempt in progress' : 'Attempt started'}
            </Badge>
            {view.attemptNumber !== null && (
              <span className={styles.muted}>Attempt {String(view.attemptNumber)}</span>
            )}
          </span>
        }
      />
      <Alert status="info" title="The exam screen is not available in this version yet.">
        The server recorded your attempt and its times below. Questions cannot be answered here yet.
      </Alert>
      <Card as="section" title="Your attempt">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Started (server time)</dt>
            <dd>{formatStudentDateTime(view.startedAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Ends (server time)</dt>
            <dd>{formatStudentDateTime(view.expiresAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Time left, as the server counts it</dt>
            <dd className={styles.countdown} role="timer">
              {remaining}
            </dd>
          </div>
        </dl>
      </Card>
      <div className={styles.actions}>
        <Link to={examLink}>Back to the exam page</Link>
        <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
      </div>
    </div>
  );
}

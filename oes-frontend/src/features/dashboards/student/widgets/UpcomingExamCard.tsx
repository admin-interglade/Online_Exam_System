import { useEffect } from 'react';
import { CalendarClock, Play } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { useSecondsLeft } from '@/hooks/use-seconds-left';
import { type DashboardUpcomingExam } from '@/types/student-dashboard';

import { formatCountdown, formatDateTime } from '../student-dashboard-model';
import { STUDENT_DESTINATIONS } from '../student-destinations';
import { DashboardAction } from './DashboardAction';

import styles from '../StudentDashboard.module.css';

export interface UpcomingExamCardProps {
  exam: DashboardUpcomingExam | null;
  /** When the dashboard response arrived (ms): the base for the server's relative seconds. */
  receivedAt: number;
  /** Asks the backend for fresh state when a window opens or closes on screen. */
  onWindowChange: () => void;
}

/**
 * The next exam, its schedule and a countdown from the server's clock. Start Exam appears only
 * while the backend reports the window open and the student eligible; the start endpoint
 * re-checks both. Window changes are never decided here: reaching zero asks the backend.
 */
export function UpcomingExamCard({ exam, receivedAt, onWindowChange }: UpcomingExamCardProps) {
  const title = 'Upcoming exam';
  const opensIn = useSecondsLeft(
    exam?.windowStatus === 'NOT_OPEN' ? exam.startsInSeconds : null,
    receivedAt,
  );
  const closesIn = useSecondsLeft(
    exam?.windowStatus === 'OPEN' ? exam.endsInSeconds : null,
    receivedAt,
  );

  useEffect(() => {
    if (opensIn === 0 || closesIn === 0) onWindowChange();
  }, [opensIn, closesIn, onWindowChange]);

  if (!exam) {
    return (
      <Card as="section" aria-label={title} title={title}>
        <EmptyState
          icon={CalendarClock}
          title="No upcoming exam"
          description="Exams you can take will appear here when they are scheduled."
        />
      </Card>
    );
  }

  const windowClosedOnScreen = exam.windowStatus === 'OPEN' && closesIn === 0;
  const canStart = exam.canStart && !windowClosedOnScreen;

  return (
    <Card as="section" aria-label={title} title={title}>
      <p className={styles.examTitle}>{exam.title}</p>
      <dl className={styles.facts}>
        {exam.levelName && (
          <div className={styles.fact}>
            <dt>Level</dt>
            <dd>{exam.levelName}</dd>
          </div>
        )}
        <div className={styles.fact}>
          <dt>Starts</dt>
          <dd>{formatDateTime(exam.startsAt, exam.timeZone)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Ends</dt>
          <dd>{formatDateTime(exam.endsAt, exam.timeZone)}</dd>
        </div>
        {exam.durationMinutes !== null && (
          <div className={styles.fact}>
            <dt>Duration</dt>
            <dd>{exam.durationMinutes} minutes</dd>
          </div>
        )}
      </dl>

      <div className={styles.countdown} role="status">
        {exam.windowStatus === 'NOT_OPEN' &&
          (opensIn !== null && opensIn > 0 ? (
            <>
              <Badge tone="info">Opens in {formatCountdown(opensIn)}</Badge>
              <span className={styles.muted}>
                Start Exam becomes available when the window opens.
              </span>
            </>
          ) : (
            <Badge tone="info">Waiting for the exam window to open</Badge>
          ))}
        {exam.windowStatus === 'OPEN' && !windowClosedOnScreen && (
          <Badge tone="success">
            Open{closesIn !== null ? ` · closes in ${formatCountdown(closesIn)}` : ''}
          </Badge>
        )}
        {(exam.windowStatus === 'CLOSED' || windowClosedOnScreen) && (
          <Badge tone="neutral">The exam window has closed</Badge>
        )}
      </div>

      {exam.windowStatus === 'OPEN' && !exam.canStart && !windowClosedOnScreen && (
        <p className={styles.muted}>
          You are not eligible to start this exam yet. Check your registration and payment status.
        </p>
      )}
      {canStart && (
        <DashboardAction
          to={STUDENT_DESTINATIONS.examStart?.(exam.id) ?? null}
          icon={<Play aria-hidden="true" />}
          unavailableNote="The exam screen opens here soon."
        >
          Start Exam
        </DashboardAction>
      )}
    </Card>
  );
}

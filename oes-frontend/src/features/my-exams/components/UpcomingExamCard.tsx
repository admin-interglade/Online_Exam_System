import { CalendarPlus, PlayCircle } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { type UpcomingExam } from '@/types/my-exams';

import {
  ELIGIBILITY_LABELS,
  formatExamDate,
  formatExamTime,
  formatTimezone,
  REGISTRATION_LABELS,
  startButtonView,
  upcomingStatusView,
} from '../my-exams-model';
import { useExamWindow } from '../use-exam-window';
import { ExamActionButtons } from './ExamActionButtons';
import { ExamCountdown } from './ExamCountdown';
import { ExamStatusBadge } from './ExamStatusBadge';

import styles from '../MyExams.module.css';

export interface UpcomingExamCardProps {
  exam: UpcomingExam;
  /** Server time minus device time, so every card counts on the server's clock. */
  offsetMs: number;
  /** The window opened or closed on screen: ask the backend for the new state. */
  onWindowChange: () => void;
  onStart: (exam: UpcomingExam, kind: 'START' | 'CONTINUE') => void;
  starting: boolean;
  onAddToCalendar: (exam: UpcomingExam) => void;
  downloadingCalendar: boolean;
  error: string | null;
  onDismissError: () => void;
}

/**
 * One upcoming exam: name and level, date and window in the organization's zone, the backend's
 * registration and eligibility state, a live countdown, Add to Calendar and Start / Continue.
 * The button follows the backend's `canStart`; the countdown only closes it once the window has
 * passed on the server-aligned clock.
 */
export function UpcomingExamCard({
  exam,
  offsetMs,
  onWindowChange,
  onStart,
  starting,
  onAddToCalendar,
  downloadingCalendar,
  error,
  onDismissError,
}: UpcomingExamCardProps) {
  const examWindow = useExamWindow(exam.startAt, exam.endAt, offsetMs, onWindowChange);
  const button = startButtonView(exam, examWindow.phase);
  const status =
    examWindow.phase === 'CLOSED' ? upcomingStatusView('EXPIRED') : upcomingStatusView(exam.status);
  const titleId = `upcoming-${exam.examId}`;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.titleBlock}>
          <h3 id={titleId} className={styles.cardTitle}>
            {exam.examName}
          </h3>
          <p className={styles.level}>{exam.levelName}</p>
        </div>
        <ExamStatusBadge view={status} />
      </header>

      <dl className={styles.facts}>
        <div>
          <dt>Date</dt>
          <dd>{formatExamDate(exam.examDate)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>
            {formatExamTime(exam.startTime)} – {formatExamTime(exam.endTime)}
          </dd>
        </div>
        <div>
          <dt>Timezone</dt>
          <dd>{formatTimezone(exam.timezone, exam.startAt)}</dd>
        </div>
        {exam.slotLabel ? (
          <div>
            <dt>Slot</dt>
            <dd>{exam.slotLabel}</dd>
          </div>
        ) : null}
        <div>
          <dt>Registration</dt>
          <dd>{REGISTRATION_LABELS[exam.registrationStatus]}</dd>
        </div>
        <div>
          <dt>Eligibility</dt>
          <dd>{ELIGIBILITY_LABELS[exam.eligibilityStatus]}</dd>
        </div>
      </dl>

      <ExamCountdown phase={examWindow.phase} remainingMs={examWindow.remainingMs} />

      {exam.message && !button.enabled ? <p className={styles.note}>{exam.message}</p> : null}
      {error ? (
        <Alert status="error" title="The exam could not be opened" onDismiss={onDismissError}>
          {error}
        </Alert>
      ) : null}

      <ExamActionButtons
        className={styles.actions}
        actions={[
          {
            id: 'calendar',
            label: 'Add to Calendar',
            icon: <CalendarPlus aria-hidden="true" />,
            onClick: () => onAddToCalendar(exam),
            disabled: examWindow.phase === 'CLOSED',
            loading: downloadingCalendar,
          },
          {
            id: 'start',
            label: button.label,
            icon: <PlayCircle aria-hidden="true" />,
            variant: 'primary',
            onClick: () => onStart(exam, button.kind),
            disabled: !button.enabled,
            loading: starting,
          },
        ]}
      />
    </article>
  );
}

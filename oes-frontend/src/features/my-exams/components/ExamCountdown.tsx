import { Clock } from 'lucide-react';

import { formatCountdown, type WindowPhase } from '../my-exams-model';

import styles from '../MyExams.module.css';

/**
 * The live countdown: "Starts in 02d 04h 32m 15s" before the window, "Ends in …" while it is
 * open, then "Exam window closed". Presentational: the ticking clock is `useExamWindow`. Screen
 * readers are not interrupted every second (`aria-live="off"`); the text is read on focus.
 */
export function ExamCountdown({
  phase,
  remainingMs,
}: {
  phase: WindowPhase;
  remainingMs: number | null;
}) {
  if (phase === 'CLOSED' || remainingMs === null) {
    return (
      <p className={styles.countdown}>
        <Clock aria-hidden="true" />
        <span>Exam window closed</span>
      </p>
    );
  }
  return (
    <p className={styles.countdown}>
      <Clock aria-hidden="true" />
      <span>{phase === 'BEFORE' ? 'Starts in' : 'Ends in'}</span>
      <span role="timer" aria-live="off" className={styles.countdownValue}>
        {formatCountdown(remainingMs)}
      </span>
    </p>
  );
}

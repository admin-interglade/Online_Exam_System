import { Clock, Maximize, WifiOff } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { cn } from '@/utils/class-names';

import { formatClock } from '../runner-model';
import { SaveIndicator, type SaveSummary } from './SaveIndicator';

import styles from '../ExamRunner.module.css';

interface RunnerHeaderProps {
  examName: string;
  studentName: string | null;
  sectionName: string | null;
  remaining: number;
  timeUp: boolean;
  fullscreenLabel: string;
  online: boolean;
  save: SaveSummary;
  pendingCount: number;
  onRetry: () => void;
  onSubmit: () => void;
  submitDisabled: boolean;
}

export function RunnerHeader({
  examName,
  studentName,
  sectionName,
  remaining,
  timeUp,
  fullscreenLabel,
  online,
  save,
  pendingCount,
  onRetry,
  onSubmit,
  submitDisabled,
}: RunnerHeaderProps) {
  const low = remaining <= 300;
  return (
    <header className={styles.header}>
      <div className={styles.headerMain}>
        <h1 className={styles.examName}>{examName}</h1>
        <p className={styles.muted}>
          {studentName ? <span>{studentName}</span> : null}
          {sectionName ? <span>Section: {sectionName}</span> : null}
        </p>
      </div>
      <div className={styles.headerStatus}>
        <span
          role="timer"
          aria-label="Time remaining"
          className={cn(styles.timer, low && styles.timerLow)}
        >
          <Clock aria-hidden="true" />
          {timeUp ? 'Time is up' : formatClock(remaining)}
        </span>
        <span className={styles.chip}>
          <Maximize aria-hidden="true" />
          {fullscreenLabel}
        </span>
        {online ? null : (
          <span className={cn(styles.chip, styles.chipWarn)} role="status">
            <WifiOff aria-hidden="true" />
            Offline
          </span>
        )}
        <SaveIndicator summary={save} pendingCount={pendingCount} onRetry={onRetry} />
        <Button variant="primary" onClick={onSubmit} disabled={submitDisabled}>
          Submit Exam
        </Button>
      </div>
    </header>
  );
}

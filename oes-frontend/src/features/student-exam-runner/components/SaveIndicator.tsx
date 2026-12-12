import { Check, CloudOff, LoaderCircle, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/buttons/Button';

import styles from '../ExamRunner.module.css';

/** SAVED: all confirmed. SAVING: being sent. WAITING: kept on this device until the connection is back. */
export type SaveSummary = 'SAVED' | 'SAVING' | 'WAITING' | 'FAILED';

interface SaveIndicatorProps {
  summary: SaveSummary;
  /** Answers not yet confirmed by the server. */
  pendingCount?: number;
  onRetry: () => void;
}

/** A small, always-visible sync indicator: answers are never silently lost, and never block. */
export function SaveIndicator({ summary, pendingCount = 0, onRetry }: SaveIndicatorProps) {
  const count = pendingCount > 0 ? ` (${String(pendingCount)} pending)` : '';
  if (summary === 'FAILED') {
    return (
      <span className={styles.saveFailed} role="alert">
        <TriangleAlert aria-hidden="true" />
        Not saved{count}
        <Button variant="link" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </span>
    );
  }
  if (summary === 'WAITING') {
    return (
      <span className={`${styles.saveWarning} ${styles.waitingChip}`} role="status">
        <CloudOff aria-hidden="true" />
        Saved on this device, waiting for connection{count}
      </span>
    );
  }
  return (
    <span className={styles.chip} role="status">
      {summary === 'SAVING' ? (
        <>
          <LoaderCircle aria-hidden="true" className={styles.spin} />
          Saving…{count}
        </>
      ) : (
        <>
          <Check aria-hidden="true" />
          Saved
        </>
      )}
    </span>
  );
}

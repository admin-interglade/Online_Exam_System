import { type AttemptHistoryItem } from '@/types/reattempt';
import { type Tone } from '@/types/ui';

import { EXAM_HISTORY_CONTENT as COPY } from './content/exam-history-content';

/**
 * Display helpers for one history row. Score, result and rank exist only for a published result
 * (the parser already drops them otherwise); a pending result always reads "Result pending".
 */

export function scoreText(row: AttemptHistoryItem): string | null {
  if (!row.resultPublished || row.percentage === null) return null;
  return `${String(Math.round(row.percentage * 10) / 10)}%`;
}

export function resultView(row: AttemptHistoryItem): { label: string; tone: Tone } {
  if (!row.resultPublished || row.result === null || row.result === 'PENDING') {
    // An attempt that never reached a result (registered, cancelled) has nothing pending.
    const waiting =
      row.result === 'PENDING' || row.status === 'COMPLETED' || row.status === 'IN_PROGRESS';
    return waiting
      ? { label: COPY.resultPending, tone: 'neutral' }
      : { label: COPY.notAvailable, tone: 'neutral' };
  }
  return {
    label: COPY.results[row.result],
    tone: row.result === 'QUALIFIED' ? 'success' : 'neutral',
  };
}

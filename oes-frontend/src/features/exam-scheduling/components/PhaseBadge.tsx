import { Badge } from '@/components/common/Badge';
import { type EventPhase } from '@/types/exam-scheduling';

import { HEADLINE, PHASE_LABEL } from '../scheduling-model';

import styles from '../ExamScheduling.module.css';

/**
 * The event's headline status (Draft, Scheduled, In progress, Completed, Cancelled) with the
 * server's finer phase as text, so the state is never conveyed by color alone.
 */
export function PhaseBadge({ phase, detail = false }: { phase: EventPhase; detail?: boolean }) {
  const headline = HEADLINE[phase];
  return (
    <span className={styles.stack}>
      <Badge tone={headline.tone} dot>
        {headline.label}
      </Badge>
      {detail && PHASE_LABEL[phase] !== headline.label && (
        <span className={styles.muted}>{PHASE_LABEL[phase]}</span>
      )}
    </span>
  );
}

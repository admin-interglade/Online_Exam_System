import { ShieldCheck, Video } from 'lucide-react';

import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { PROCTORING_REVIEW_PATHS } from '@/features/proctoring-review/access';
import { type AttemptReview } from '@/types/result-review';

import {
  flagTypeLabel,
  formatCount,
  formatScore,
  formatWhen,
  SEVERITY_LABELS,
  SEVERITY_TONES,
} from '../review-model';

import styles from '../ResultReview.module.css';

interface ProctoringFlagsPanelProps {
  readonly attemptId: string;
  readonly proctoring: AttemptReview['proctoring'];
}

/** Warning and critical proctoring events of the attempt, as recorded by the server. */
export function ProctoringFlagsPanel({ attemptId, proctoring }: ProctoringFlagsPanelProps) {
  return (
    <Card
      as="section"
      title="Proctoring flags"
      aria-label="Proctoring flags"
      actions={
        proctoring.evidenceAvailable ? (
          <CtaLink
            to={PROCTORING_REVIEW_PATHS.attempt(attemptId)}
            variant="secondary"
            size="md"
            leadingIcon={<Video aria-hidden="true" />}
          >
            View evidence
          </CtaLink>
        ) : undefined
      }
    >
      {proctoring.flagCount === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No proctoring flags"
          description="No warning or critical event was recorded for this attempt."
        />
      ) : (
        <div className={styles.column}>
          <dl className={styles.facts}>
            <div>
              <dt>Flags</dt>
              <dd>{formatCount(proctoring.flagCount)}</dd>
            </div>
            <div>
              <dt>Highest severity</dt>
              <dd>
                {proctoring.highestSeverity ? (
                  <Badge tone={SEVERITY_TONES[proctoring.highestSeverity]}>
                    {SEVERITY_LABELS[proctoring.highestSeverity]}
                  </Badge>
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div>
              <dt>Integrity score</dt>
              <dd>{formatScore(proctoring.integrityScore)}</dd>
            </div>
            <div>
              <dt>Flagged by rules</dt>
              <dd>
                {proctoring.flaggedByRules ? `Yes, ${formatWhen(proctoring.flaggedAt)}` : 'No'}
              </dd>
            </div>
          </dl>
          {proctoring.needsReview ? (
            <p>
              <Badge tone="warning">Needs review</Badge>{' '}
              <span className={styles.muted}>
                Flagged attempts must be approved, withheld or disqualified before publication.
              </span>
            </p>
          ) : (
            <p className={styles.muted}>
              Warnings alone do not block publication. The result can still be withheld or
              disqualified.
            </p>
          )}
          {proctoring.countsByType.length > 0 && (
            <ul className={styles.chips} aria-label="Flags by type">
              {proctoring.countsByType.map((entry) => (
                <li key={entry.type}>
                  <Badge tone="neutral" size="sm">
                    {flagTypeLabel(entry.type)}: {formatCount(entry.count)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className={styles.visuallyHidden}>Flagged events</caption>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Event</th>
                  <th scope="col">Severity</th>
                </tr>
              </thead>
              <tbody>
                {proctoring.flags.map((flag) => (
                  <tr key={flag.eventId}>
                    <td>{formatWhen(flag.occurredAt)}</td>
                    <td>{flagTypeLabel(flag.type)}</td>
                    <td>
                      <Badge tone={SEVERITY_TONES[flag.severity]} size="sm">
                        {SEVERITY_LABELS[flag.severity]}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {proctoring.flagsTruncated && (
            <p className={styles.muted}>
              Only the latest events are listed.
              {proctoring.evidenceAvailable ? ' Open the evidence to see all of them.' : ''}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

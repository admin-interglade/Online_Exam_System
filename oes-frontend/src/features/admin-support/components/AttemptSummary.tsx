import { ExternalLink } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type AttemptSummary as AttemptSummaryData } from '@/types/admin-support';

import { formatInstant, humanize, levelLabel, type SafeLink } from '../support-model';
import { CopyButton } from './CopyButton';

import styles from '../AdminSupport.module.css';

/** The attempt at the top of its timeline, and the monitoring links the server provided. */
export function AttemptSummary({
  attempt,
  links,
}: {
  attempt: AttemptSummaryData;
  links: readonly SafeLink[];
}) {
  return (
    <section className={styles.panel} aria-label="Attempt summary">
      <dl className={styles.summary}>
        <div>
          <dt>Attempt ID</dt>
          <dd className={styles.idRow}>
            <span className={styles.mono}>{attempt.attemptId}</span>
            <CopyButton value={attempt.attemptId} label="attempt ID" />
          </dd>
        </div>
        <div>
          <dt>Student ID</dt>
          <dd className={styles.mono}>{attempt.studentId}</dd>
        </div>
        <div>
          <dt>Exam</dt>
          <dd>
            {attempt.examName ?? '—'}
            <br />
            <span className={`${styles.muted} ${styles.mono}`}>{attempt.examId}</span>
          </dd>
        </div>
        <div>
          <dt>Exam level</dt>
          <dd>{levelLabel(attempt.examLevel)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <Badge>{humanize(attempt.status)}</Badge>
          </dd>
        </div>
        <div>
          <dt>Started at</dt>
          <dd>{formatInstant(attempt.startedAt, true)}</dd>
        </div>
        <div>
          <dt>Submitted at</dt>
          <dd>{formatInstant(attempt.submittedAt, true)}</dd>
        </div>
      </dl>
      {links.length > 0 && (
        <ul className={styles.links} aria-label="Related links">
          {links.map((link) => (
            <li key={link.label}>
              <a href={link.href} target="_blank" rel="noopener noreferrer">
                {link.label} <ExternalLink aria-hidden="true" size={14} />
                <span className="srOnly"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

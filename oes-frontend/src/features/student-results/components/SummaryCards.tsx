import { type ReactNode } from 'react';

import { type ResultsSummary } from '@/types/student-results';

import { NO_VALUE, percentOrDash, timeOrDash } from '../results-model';

import styles from '../StudentResults.module.css';

function Value({ children, missing }: { children: ReactNode; missing: boolean }) {
  return missing ? (
    <>
      <span aria-hidden="true">{NO_VALUE}</span>
      <span className="srOnly">Not available</span>
    </>
  ) : (
    children
  );
}

/**
 * Totals over every matching practice test (not just this page), as the backend computed them.
 * A figure the backend could not compute (no tests yet) shows a dash, never an empty value.
 */
export function SummaryCards({ summary }: { summary: ResultsSummary }) {
  const cards: ReadonlyArray<{ label: string; value: string; missing: boolean }> = [
    { label: 'Practice tests completed', value: String(summary.totalAttempts), missing: false },
    {
      label: 'Average score',
      value: percentOrDash(summary.averagePercentage),
      missing: summary.averagePercentage === null,
    },
    {
      label: 'Best score',
      value: percentOrDash(summary.bestPercentage),
      missing: summary.bestPercentage === null,
    },
    {
      label: 'Latest score',
      value: percentOrDash(summary.latestPercentage),
      missing: summary.latestPercentage === null,
    },
    {
      label: 'Average time taken',
      value: timeOrDash(summary.averageTimeTakenSeconds),
      missing: summary.averageTimeTakenSeconds === null,
    },
  ];
  return (
    <section aria-label="Practice summary">
      <dl className={styles.summary}>
        {cards.map((card) => (
          <div key={card.label} className={styles.summaryCard}>
            <dt>{card.label}</dt>
            <dd>
              <Value missing={card.missing}>{card.value}</Value>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

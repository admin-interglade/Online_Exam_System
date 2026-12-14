import { type CSSProperties } from 'react';

import { type SectionAnalysis } from '@/types/exam-evaluation';

import { comparisonBars, formatNumber } from '../result-model';

import styles from '../StudentResult.module.css';

/**
 * The student's section score next to the anonymous section average and topper score, as bars
 * on the section maximum. Nothing here names or identifies another student.
 */
export function PerformanceComparison({ section }: { section: SectionAnalysis }) {
  const bars = comparisonBars(section);
  if (bars.length === 0) return null;
  return (
    <ul className={styles.comparison} aria-label={`${section.name}: comparison`}>
      {bars.map((bar) => (
        <li key={bar.key} className={styles.comparisonRow}>
          <span>{bar.label}</span>
          <span
            className={bar.key === 'you' ? `${styles.bar} ${styles.barYou}` : styles.bar}
            aria-hidden="true"
            style={{ '--bar-width': bar.width } as CSSProperties}
          >
            <span className={styles.barFill} />
          </span>
          <span className={styles.comparisonValue}>{formatNumber(bar.value)}</span>
        </li>
      ))}
    </ul>
  );
}

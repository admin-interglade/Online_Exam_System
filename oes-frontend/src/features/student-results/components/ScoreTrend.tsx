import { LineChart } from '@/components/charts';
import { Card } from '@/components/common/Card';
import { formatPercent } from '@/features/practice-test/practice-model';
import { type TrendPoint } from '@/types/student-results';

import { trendPoints } from '../results-model';

import styles from '../StudentResults.module.css';

export const MIN_TREND_POINTS = 2;

/** Percentage of each recent practice test over time, with a table of the same values. */
export function ScoreTrend({
  trend,
  trendLimit,
}: {
  trend: readonly TrendPoint[];
  trendLimit: number;
}) {
  return (
    <Card as="section" title="Score progression">
      {trend.length < MIN_TREND_POINTS ? (
        <p role="status" className={styles.note}>
          Complete at least {MIN_TREND_POINTS} practice tests to see a trend.
        </p>
      ) : (
        <div className={styles.stack}>
          <LineChart
            title="Score (percentage) of each practice test, oldest to newest"
            points={trendPoints(trend)}
            valueLabel="Score"
            categoryLabel="Submitted"
            formatValue={formatPercent}
          />
          {trend.length >= trendLimit && (
            <p className={styles.note}>Showing your latest {trendLimit} practice tests.</p>
          )}
        </div>
      )}
    </Card>
  );
}

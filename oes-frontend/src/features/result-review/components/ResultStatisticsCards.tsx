import { StatCard } from '@/components/common/StatCard';
import { type ReviewSummary } from '@/types/result-review';

import { formatCount, formatPercent, formatScore } from '../review-model';

import styles from '../ResultReview.module.css';

interface ResultStatisticsCardsProps {
  readonly summary: ReviewSummary;
}

/** Counts and statistics exactly as the server calculated them. */
export function ResultStatisticsCards({ summary }: ResultStatisticsCardsProps) {
  const stats = summary.statistics;
  return (
    <>
      <div className={styles.counters} role="group" aria-label="Review progress">
        <StatCard label="Total attempts" value={formatCount(summary.totalAttempts)} />
        <StatCard
          label="Evaluated"
          value={formatCount(summary.evaluatedAttempts)}
          hint={
            summary.pendingEvaluation > 0
              ? `${formatCount(summary.pendingEvaluation)} pending evaluation`
              : undefined
          }
        />
        <StatCard
          label="Pending review"
          value={formatCount(summary.pendingReview)}
          tone={summary.pendingReview > 0 ? 'warning' : undefined}
          highlighted={summary.pendingReview > 0}
          hint={`${formatCount(summary.flaggedAttempts)} flagged in total`}
        />
        <StatCard label="Eligible for publication" value={formatCount(summary.eligibleResults)} />
        <StatCard label="Published" value={formatCount(summary.publishedResults)} />
        <StatCard label="Withheld" value={formatCount(summary.withheldAttempts)} />
        <StatCard label="Disqualified" value={formatCount(summary.disqualifiedAttempts)} />
      </div>
      <div className={styles.counters} role="group" aria-label="Result statistics">
        <StatCard label="Passed" value={formatCount(stats.passCount)} />
        <StatCard label="Failed" value={formatCount(stats.failCount)} />
        <StatCard label="Pass rate" value={formatPercent(stats.passPercentage)} />
        <StatCard label="Average score" value={formatScore(stats.averageScore)} />
        <StatCard label="Highest score" value={formatScore(stats.highestScore)} />
        <StatCard label="Lowest score" value={formatScore(stats.lowestScore)} />
      </div>
    </>
  );
}

import { LineChart } from '@/components/charts';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { type PlanProgress, type ProgressHistoryPoint } from '@/types/improvement-plan';

import { PLAN_CONTENT } from '../content/improvement-plan-content';
import { formatScore, seriesByTopic } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

export interface TrendSectionProps {
  history: readonly ProgressHistoryPoint[] | undefined;
  progress: PlanProgress | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

/** Practice score trend per topic: an SVG line chart whose data is also a table. */
export function TrendSection({ history, progress, loading, failed, onRetry }: TrendSectionProps) {
  const copy = PLAN_CONTENT.trend;
  const series = history ? seriesByTopic(history) : [];
  const improvement = progress?.practice.improvement ?? null;
  return (
    <Card as="section" aria-label={copy.title} title={copy.title}>
      {loading && !history && <Skeleton height="var(--size-modal-sm)" />}
      {failed && <ErrorState title={copy.loadError} onRetry={onRetry} />}
      {history && series.length === 0 && <p className={styles.message}>{copy.empty}</p>}
      {series.length > 0 && (
        <div className={styles.stack}>
          {improvement !== null && (
            <p className={styles.message}>{copy.improvement(Math.round(improvement))}</p>
          )}
          {series.map((entry) => (
            <LineChart
              key={entry.topic}
              title={copy.chartTitle(entry.topic)}
              points={entry.points}
              valueLabel={copy.valueLabel}
              formatValue={formatScore}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

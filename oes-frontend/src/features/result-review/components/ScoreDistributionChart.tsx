import { BarChart3 } from 'lucide-react';

import { ColumnChart } from '@/components/charts/ColumnChart';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type ReviewSummary } from '@/types/result-review';

import { formatCount } from '../review-model';

interface ScoreDistributionChartProps {
  readonly distribution: ReviewSummary['scoreDistribution'];
  /** No eligible result yet (the server's count). */
  readonly empty: boolean;
}

/** Score bands of the eligible results, as counted by the server. */
export function ScoreDistributionChart({ distribution, empty }: ScoreDistributionChartProps) {
  return (
    <Card as="section" title="Score distribution" aria-label="Score distribution">
      {empty ? (
        <EmptyState
          icon={BarChart3}
          title="No evaluated results yet"
          description="The distribution appears once results are evaluated."
        />
      ) : (
        <ColumnChart
          title="Students per percentage band"
          valueLabel="Students"
          formatValue={formatCount}
          points={distribution.map((band) => ({
            key: band.range,
            label: band.range,
            value: band.count,
          }))}
        />
      )}
    </Card>
  );
}

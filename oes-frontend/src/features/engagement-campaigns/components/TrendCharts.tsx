import { ColumnChart } from '@/components/charts/ColumnChart';
import { LineChart } from '@/components/charts/LineChart';
import { Card } from '@/components/common/Card';
import { type DayMetrics } from '@/types/engagement';

import { shortDay } from '../dashboard-model';
import { formatCount } from '../engagement-labels';

import styles from '../EngagementCampaigns.module.css';

/** Messages sent and re-registrations per day: two charts, each with its own scale. */
export function TrendCharts({ days }: { days: readonly DayMetrics[] }) {
  const points = (read: (day: DayMetrics) => number) =>
    days.map((day) => ({ key: day.day, label: shortDay(day.day), value: read(day) }));
  const peak = Math.max(1, ...days.map((day) => day.sent));
  return (
    <Card as="section" aria-label="Daily trend" title="Daily trend">
      {days.length === 0 ? (
        <p className={styles.muted}>There is nothing to chart for this period.</p>
      ) : (
        <div className={styles.column}>
          <LineChart
            title="Messages sent per day"
            valueLabel="Sent"
            categoryLabel="Day"
            points={points((day) => day.sent)}
            min={0}
            max={peak}
            formatValue={(value) => formatCount(Math.round(value))}
          />
          <ColumnChart
            title="Re-registrations per day"
            valueLabel="Re-registered"
            points={points((day) => day.reRegistrationCompleted)}
            formatValue={formatCount}
          />
        </div>
      )}
    </Card>
  );
}

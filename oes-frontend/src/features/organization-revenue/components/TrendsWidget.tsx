import { TrendingUp } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { ColumnChart } from '@/components/charts/ColumnChart';
import { useRevenueTrends } from '@/hooks/use-organization-revenue-queries';
import { type TrendPeriod } from '@/types/organization-revenue';

import { DashboardWidget } from '../../dashboards/portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod, formatShortDay } from '../../dashboards/portal-admin/format';
import { formatMoney } from '../format';
import { type RevenueWidgetProps } from './widget-props';

import dashboard from '../../dashboards/portal-admin/components/dashboard.module.css';
import styles from '../OrganizationRevenue.module.css';

const PERIOD_LABELS: Record<TrendPeriod, string> = { day: 'Day', week: 'Week', month: 'Month' };

function bucketLabel(key: string, period: TrendPeriod): string {
  if (period === 'month') {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${key}T00:00:00Z`));
  }
  return period === 'week' ? `Week of ${formatShortDay(key)}` : formatShortDay(key);
}

/** Revenue and refunds over time, by day, week (Monday) or month. Exam cycles do not exist yet. */
export function TrendsWidget({ options, params, section, setSection }: RevenueWidgetProps) {
  const query = useRevenueTrends({ ...params, period: section.groupBy });
  const data = query.data;
  const money = (value: number) =>
    data ? formatMoney(value.toFixed(2), data.currency) : String(value);
  const empty = data?.points.every(
    (point) => point.collectedCount === 0 && point.refundCount === 0,
  );
  const points = (measure: 'gross' | 'refunds' | 'net') =>
    (data?.points ?? []).map((point) => ({
      key: point.key,
      label: bucketLabel(point.key, data?.groupBy ?? 'day'),
      value: Math.max(0, Number(point[measure])),
    }));

  return (
    <DashboardWidget
      title="Revenue trend"
      icon={TrendingUp}
      className={dashboard.wide}
      period={data ? `${formatPeriod(data.period)} (${data.timeZone})` : undefined}
      query={query}
      actions={
        <div className={styles.segmented} role="group" aria-label="Group by">
          {options.trendPeriods.map((period) => (
            <Button
              key={period}
              size="sm"
              variant={section.groupBy === period ? 'primary' : 'secondary'}
              aria-pressed={section.groupBy === period}
              onClick={() => {
                setSection({ groupBy: period });
              }}
            >
              {PERIOD_LABELS[period]}
            </Button>
          ))}
          <Button
            size="sm"
            variant="secondary"
            disabled
            title={
              options.filters.examCycle.available ? undefined : options.filters.examCycle.message
            }
          >
            Exam cycle
          </Button>
        </div>
      }
      empty={
        empty
          ? {
              title: 'No payments or refunds in this period',
              description: 'Try a longer period or clear the filters.',
            }
          : null
      }
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={styles.charts}>
            <ColumnChart
              title="Gross revenue"
              valueLabel="Gross revenue"
              points={points('gross')}
              formatValue={money}
            />
            <ColumnChart
              title="Refunds"
              valueLabel="Refunds"
              points={points('refunds')}
              formatValue={money}
            />
          </div>
          <details className={styles.details}>
            <summary>Show the figures as a table</summary>
            <div className={styles.tableScroll}>
              <table className={dashboard.table}>
                <caption className="srOnly">
                  Revenue by {PERIOD_LABELS[data.groupBy].toLowerCase()}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{PERIOD_LABELS[data.groupBy]}</th>
                    <th scope="col">Payments</th>
                    <th scope="col">Gross</th>
                    <th scope="col">Refunds</th>
                    <th scope="col">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {data.points.map((point) => (
                    <tr key={point.key}>
                      <th scope="row">{formatPeriod({ from: point.from, to: point.to })}</th>
                      <td>{formatCount(point.collectedCount)}</td>
                      <td>{formatMoney(point.gross, data.currency)}</td>
                      <td>{formatMoney(point.refunds, data.currency)}</td>
                      <td>{formatMoney(point.net, data.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </DashboardWidget>
  );
}

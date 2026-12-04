import { Filter } from 'lucide-react';

import { ColumnChart } from '@/components/charts/ColumnChart';
import { useOrgRegistrations } from '@/hooks/use-organization-dashboard-queries';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod, formatShortDay } from '../../portal-admin/format';
import { formatRate } from '../../school-admin/format-rate';
import { STAGE_LABELS } from './funnel-labels';
import { FunnelChart } from './FunnelChart';
import { AppliedFilters } from './widget-parts';
import { type OrgWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './org-dashboard.module.css';

/** Registration funnel (Registered → Paid → Appeared → Qualified) and the registration trend. */
export function RegistrationsWidget({ available, supported, filters }: OrgWidgetProps) {
  const query = useOrgRegistrations(orgWidgetParams(filters, supported), available);
  const data = query.data;
  const registered = data?.funnel[0]?.count ?? 0;

  return (
    <DashboardWidget
      title="Registration funnel"
      icon={Filter}
      description={
        <>
          Students who registered in the period, followed through: paid the registration fee,
          started an exam, and passed with a published result. Each stage is part of the one before
          it.
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Registered ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      empty={
        data && registered === 0
          ? {
              title: 'No registrations in this period',
              description: 'Choose a longer period or clear the filters.',
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.columns}>
            <FunnelChart stages={data.funnel} label="Registration funnel" />
            <div className={styles.tableScroll}>
              <table className={dashboard.table}>
                <caption className={dashboard.blockTitle}>Conversion</caption>
                <thead>
                  <tr>
                    <th scope="col">Stage</th>
                    <th scope="col" className={styles.numeric}>
                      Students
                    </th>
                    <th scope="col" className={styles.numeric}>
                      From previous stage
                    </th>
                    <th scope="col" className={styles.numeric}>
                      From registered
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.funnel.map((stage) => (
                    <tr key={stage.stage}>
                      <th scope="row">{STAGE_LABELS[stage.stage]}</th>
                      <td className={styles.numeric}>{formatCount(stage.count)}</td>
                      <td className={styles.numeric}>
                        {stage.fromPrevious
                          ? `${formatRate(stage.fromPrevious.rate)} of ${formatCount(stage.fromPrevious.denominator)}`
                          : '—'}
                      </td>
                      <td className={styles.numeric}>
                        {stage.fromRegistered
                          ? `${formatRate(stage.fromRegistered.rate)} of ${formatCount(stage.fromRegistered.denominator)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <ColumnChart
            title={`Registrations per ${data.trend.granularity === 'DAY' ? 'day' : 'week'}`}
            valueLabel="Registrations"
            points={data.trend.points.map((point) => ({
              key: point.periodStart,
              label:
                data.trend.granularity === 'DAY'
                  ? formatShortDay(point.periodStart)
                  : `Week of ${formatShortDay(point.periodStart)}`,
              value: point.registered,
            }))}
          />
          <p className={dashboard.footnote}>
            “—” means there is nothing to divide by. Appeared and qualified follow the exam level
            and exam filters.
          </p>
        </div>
      )}
    </DashboardWidget>
  );
}

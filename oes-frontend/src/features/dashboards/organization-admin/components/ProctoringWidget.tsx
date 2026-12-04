import { Link } from 'react-router';
import { Eye, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';

import { BarList } from '@/components/charts/BarList';
import { StatCard } from '@/components/common/StatCard';
import { useOrgProctoring } from '@/hooks/use-organization-dashboard-queries';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod, humanizeStatus } from '../../portal-admin/format';
import { schoolDashboardPath } from '../use-org-dashboard-filters';
import { AppliedFilters } from './widget-parts';
import { type OrgWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './org-dashboard.module.css';

const incidents = (value: number) => `${formatCount(value)} incident${value === 1 ? '' : 's'}`;

/** Proctoring incidents (warning and critical events) and snapshot reviews in the period. */
export function ProctoringWidget({ available, supported, filters }: OrgWidgetProps) {
  const query = useOrgProctoring(orgWidgetParams(filters, supported), available);
  const data = query.data;
  const severity = (name: string) =>
    data?.totals.bySeverity.find((row) => row.severity === name)?.count ?? 0;

  return (
    <DashboardWidget
      title="Proctoring"
      icon={ShieldAlert}
      description={
        <>
          Incidents are warning and critical proctoring events. Reviews are flagged snapshots;
          pending means no one has reviewed them yet.
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Events ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      available={available}
      query={query}
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Incidents"
              value={formatCount(data.totals.incidents)}
              hint={`${formatCount(severity('CRITICAL'))} critical · ${formatCount(severity('WARNING'))} warning`}
              icon={<TriangleAlert />}
              tone={severity('CRITICAL') > 0 ? 'error' : 'neutral'}
            />
            <StatCard
              label="Attempts with incidents"
              value={formatCount(data.totals.attemptsWithIncidents)}
              icon={<ShieldAlert />}
              tone="warning"
            />
            <StatCard
              label="Reviews pending"
              value={formatCount(data.totals.reviews.pending)}
              hint={`${formatCount(data.totals.reviews.total)} flagged snapshots`}
              icon={<Eye />}
              tone={data.totals.reviews.pending > 0 ? 'warning' : 'neutral'}
            />
            <StatCard
              label="Reviewed"
              value={formatCount(data.totals.reviews.reviewed)}
              icon={<ShieldCheck />}
              tone="success"
            />
          </div>
          {data.totals.incidents > 0 && (
            <div className={dashboard.columns}>
              <section className={dashboard.block}>
                <h3 className={dashboard.blockTitle}>By severity</h3>
                <BarList
                  aria-label="Incidents by severity"
                  describeValue={incidents}
                  items={data.totals.bySeverity.map((row) => ({
                    id: row.severity,
                    label: humanizeStatus(row.severity),
                    value: row.count,
                  }))}
                />
              </section>
              <section className={dashboard.block}>
                <h3 className={dashboard.blockTitle}>By event type</h3>
                <BarList
                  aria-label="Incidents by event type"
                  describeValue={incidents}
                  items={data.byEventType.map((row) => ({
                    id: row.eventType,
                    label: humanizeStatus(row.eventType),
                    value: row.incidents,
                  }))}
                />
              </section>
            </div>
          )}
          {data.bySchool.length > 0 && (
            <div className={styles.tableScroll}>
              <table className={dashboard.table}>
                <caption className={dashboard.blockTitle}>By school</caption>
                <thead>
                  <tr>
                    <th scope="col">School</th>
                    <th scope="col" className={styles.numeric}>
                      Incidents
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Critical
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Attempts with incidents
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Reviews pending
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.bySchool.map((school) => (
                    <tr key={school.schoolId}>
                      <th scope="row">
                        <Link to={schoolDashboardPath(school.schoolId, filters)}>
                          {school.name}
                        </Link>
                      </th>
                      <td className={styles.numeric}>{formatCount(school.incidents)}</td>
                      <td className={styles.numeric}>{formatCount(school.critical)}</td>
                      <td className={styles.numeric}>
                        {formatCount(school.attemptsWithIncidents)}
                      </td>
                      <td className={styles.numeric}>{formatCount(school.pendingReviews)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </DashboardWidget>
  );
}

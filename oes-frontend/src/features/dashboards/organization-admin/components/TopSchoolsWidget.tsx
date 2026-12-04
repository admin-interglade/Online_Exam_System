import { useState } from 'react';
import { Link } from 'react-router';
import { Trophy } from 'lucide-react';

import { SCHOOL_PERFORMANCE_PATH } from '@/features/school-performance/paths';
import {
  ORG_TOP_SCHOOLS_LIMIT,
  useOrgTopSchools,
} from '@/hooks/use-organization-dashboard-queries';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';
import { type RankingMetric } from '@/types/organization-dashboard';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../portal-admin/format';
import { formatRate } from '../../school-admin/format-rate';
import { schoolDashboardPath } from '../use-org-dashboard-filters';
import { AppliedFilters } from './widget-parts';
import { type OrgWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './org-dashboard.module.css';

const METRICS: { id: RankingMetric; label: string }[] = [
  { id: 'performance', label: 'Performance' },
  { id: 'participation', label: 'Participation' },
];

/** Active schools ranked by average result or by participation, with the rule spelled out. */
export function TopSchoolsWidget({ available, supported, filters }: OrgWidgetProps) {
  const [metric, setMetric] = useState<RankingMetric>('performance');
  const query = useOrgTopSchools(
    orgWidgetParams(filters, supported, { metric, limit: ORG_TOP_SCHOOLS_LIMIT }),
    available,
  );
  const data = query.data;

  return (
    <DashboardWidget
      title="Top schools"
      icon={Trophy}
      description={
        <>
          {data?.criteria.description ?? 'Active schools ranked over exams in the period.'}
          <AppliedFilters supported={supported} />
        </>
      }
      period={data ? `Exams starting ${formatPeriod(data.range)} (${data.timeZone})` : undefined}
      actions={
        <div className={styles.switch} role="group" aria-label="Rank schools by">
          {METRICS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={styles.switchButton}
              aria-pressed={metric === option.id}
              onClick={() => setMetric(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      }
      available={available}
      query={query}
      empty={
        data && data.items.length === 0
          ? {
              title: 'No school qualifies yet',
              description:
                data.criteria.minimum.field === 'results'
                  ? `A school needs at least ${formatCount(data.criteria.minimum.value)} published results in the period.`
                  : `A school needs at least ${formatCount(data.criteria.minimum.value)} confirmed registrations in the period.`,
            }
          : null
      }
      className={dashboard.wide}
    >
      {data && (
        <div className={dashboard.stack}>
          <div className={styles.tableScroll}>
            <table className={dashboard.table}>
              <caption className="srOnly">
                Top schools by {metric === 'performance' ? 'average result' : 'participation'}
              </caption>
              <thead>
                <tr>
                  <th scope="col" className={styles.rank}>
                    Rank
                  </th>
                  <th scope="col">School</th>
                  {metric === 'performance' ? (
                    <>
                      <th scope="col" className={styles.numeric}>
                        Average result
                      </th>
                      <th scope="col" className={styles.numeric}>
                        Published results
                      </th>
                      <th scope="col" className={styles.numeric}>
                        Pass rate
                      </th>
                    </>
                  ) : (
                    <>
                      <th scope="col" className={styles.numeric}>
                        Participation
                      </th>
                      <th scope="col" className={styles.numeric}>
                        Appeared
                      </th>
                      <th scope="col" className={styles.numeric}>
                        Registered
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.schoolId}>
                    <td className={styles.rank}>{item.rank}</td>
                    <th scope="row">
                      <Link to={schoolDashboardPath(item.schoolId, filters)}>{item.name}</Link>
                      {item.code && <span className={styles.appliedFilters}>{item.code}</span>}
                    </th>
                    {metric === 'performance' ? (
                      <>
                        <td className={styles.numeric}>{formatRate(item.averagePercentage)}</td>
                        <td className={styles.numeric}>{formatCount(item.results)}</td>
                        <td className={styles.numeric}>{formatRate(item.passRate)}</td>
                      </>
                    ) : (
                      <>
                        <td className={styles.numeric}>{formatRate(item.participationRate)}</td>
                        <td className={styles.numeric}>{formatCount(item.appeared)}</td>
                        <td className={styles.numeric}>{formatCount(item.registered)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={dashboard.footnote}>
            {formatCount(data.rankedSchools)} of {formatCount(data.participatingSchools)} schools
            with activity qualify. Schools with equal figures share a rank. Organization average
            result: {formatRate(data.organizationAveragePercentage)}.{' '}
            <Link to={SCHOOL_PERFORMANCE_PATH}>Compare all schools</Link>
          </p>
        </div>
      )}
    </DashboardWidget>
  );
}

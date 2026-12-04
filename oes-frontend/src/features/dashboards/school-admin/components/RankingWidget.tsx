import { Medal } from 'lucide-react';

import { useSchoolRanking } from '@/hooks/use-school-admin-dashboard-queries';
import { widgetParams } from '@/services/school-admin-dashboard/school-admin-dashboard-service';
import { type SchoolRanking } from '@/types/school-admin-dashboard';

import { DashboardWidget } from '../../portal-admin/components/DashboardWidget';
import { formatCount, formatPeriod } from '../../portal-admin/format';
import { formatRate } from '../format-rate';
import { AppliedFilters } from './widget-parts';
import { type SchoolWidgetProps } from './widget-props';

import dashboard from '../../portal-admin/components/dashboard.module.css';
import styles from './school-dashboard.module.css';

function Position({ data }: { data: SchoolRanking }) {
  const { school, rankedSchools, criteria } = data;
  if (school.status === 'RANKED' && school.rank !== null) {
    return (
      <p className={styles.rankFigure}>
        <span className={styles.rankValue}>#{school.rank}</span>
        <span className={dashboard.muted}>of {formatCount(rankedSchools)} ranked schools</span>
      </p>
    );
  }
  if (school.status === 'TOO_FEW_RESULTS') {
    return (
      <p className={dashboard.muted}>
        Not ranked: your school has {formatCount(school.results)} published{' '}
        {school.results === 1 ? 'result' : 'results'} in this period; at least{' '}
        {formatCount(criteria.minimumResults)} are needed.
      </p>
    );
  }
  return <p className={dashboard.muted}>Not ranked: no published results in this period.</p>;
}

/**
 * Section F: the school's position among the organization's schools. The backend returns only
 * this school's figures and organization-wide aggregates; no other school is named.
 */
export function RankingWidget({ available, supported, filters }: SchoolWidgetProps) {
  const query = useSchoolRanking(widgetParams(filters, supported), available);
  const data = query.data;

  return (
    <DashboardWidget
      title="School ranking"
      icon={Medal}
      description={<AppliedFilters supported={supported} />}
      period={data ? `Exams started ${formatPeriod(data.range)}` : undefined}
      available={available}
      query={query}
    >
      {data && (
        <div className={dashboard.stack}>
          <Position data={data} />
          <dl className={dashboard.figures}>
            <div className={dashboard.figure}>
              <dt>Your average</dt>
              <dd>{formatRate(data.school.averagePercentage)}</dd>
            </div>
            <div className={dashboard.figure}>
              <dt>All schools’ average</dt>
              <dd>{formatRate(data.organizationAveragePercentage)}</dd>
            </div>
            <div className={dashboard.figure}>
              <dt>Your pass rate</dt>
              <dd>{formatRate(data.school.passRate)}</dd>
            </div>
            <div className={dashboard.figure}>
              <dt>Results counted</dt>
              <dd>{formatCount(data.school.results)}</dd>
            </div>
            <div className={dashboard.figure}>
              <dt>Schools with results</dt>
              <dd>{formatCount(data.participatingSchools)}</dd>
            </div>
          </dl>
          <p className={dashboard.footnote}>
            {data.criteria.description} Schools need at least{' '}
            {formatCount(data.criteria.minimumResults)} results to be ranked; equal averages share a
            rank. Only totals are shown for other schools.
          </p>
        </div>
      )}
    </DashboardWidget>
  );
}

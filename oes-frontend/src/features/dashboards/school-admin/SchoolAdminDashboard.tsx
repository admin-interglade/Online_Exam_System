import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ROLES } from '@/constants/roles';
import {
  useRefreshSchoolDashboard,
  useSchoolDashboardOverview,
} from '@/hooks/use-school-admin-dashboard-queries';
import { type SchoolDashboardOverview, type SchoolWidgetId } from '@/types/school-admin-dashboard';

import { DASHBOARDS } from '../dashboard-config';
import { BulkUploadsWidget } from '../portal-admin/components/UnavailableWidgets';
import { formatInstant } from '../portal-admin/format';
import { ExamsWidget } from './components/ExamsWidget';
import { FilterBar } from './components/FilterBar';
import { PaymentsWidget } from './components/PaymentsWidget';
import { PerformanceWidget } from './components/PerformanceWidget';
import { RankingWidget } from './components/RankingWidget';
import { StudentsWidget } from './components/StudentsWidget';
import { TopPerformersWidget } from './components/TopPerformersWidget';
import { useSchoolDashboardFilters } from './use-school-dashboard-filters';

import dashboard from '../portal-admin/components/dashboard.module.css';
import styles from './components/school-dashboard.module.css';

function Widgets({ overview }: { overview: SchoolDashboardOverview }) {
  const { filters, update, reset } = useSchoolDashboardFilters();
  const props = (id: SchoolWidgetId) => {
    const widget = overview.widgets[id];
    return {
      available: widget?.available === true,
      supported: widget?.filters ?? [],
      filters,
      timeZone: overview.timeZone,
    };
  };

  return (
    <>
      <FilterBar overview={overview} filters={filters} onChange={update} onReset={reset} />
      <div className={dashboard.grid}>
        <StudentsWidget {...props('students')} />
        <PaymentsWidget {...props('payments')} />
        <RankingWidget {...props('ranking')} />
        <ExamsWidget {...props('exams')} />
        <PerformanceWidget {...props('performance')} />
        <TopPerformersWidget {...props('topPerformers')} />
        {overview.widgets.bulkUploads?.available ? null : <BulkUploadsWidget />}
      </div>
    </>
  );
}

/**
 * School Admin dashboard: one school's students, payments, exams, performance, ranking and
 * uploads. The school is the signed-in admin's, decided by the backend from the session; the
 * page never sends a school id. The overview (school, filters, which widgets exist) loads first;
 * then every widget loads, fails and retries on its own.
 */
export function SchoolAdminDashboard() {
  const overview = useSchoolDashboardOverview();
  const { refresh, refreshing } = useRefreshSchoolDashboard();
  const data = overview.data;

  return (
    <>
      <PageHeader
        title={data ? data.school.name : DASHBOARDS[ROLES.SCHOOL_ADMIN].title}
        description={
          data
            ? `School dashboard${data.school.city ? ` · ${data.school.city}` : ''}${
                data.school.code ? ` · ${data.school.code}` : ''
              }`
            : 'Students, payments, exams and results of your school.'
        }
        actions={
          <div className={styles.headerActions}>
            {data && (
              <span className={styles.updatedAt}>
                Updated {formatInstant(data.generatedAt, data.timeZone)}
              </span>
            )}
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={refreshing}
              onClick={() => void refresh()}
            >
              Refresh
            </Button>
          </div>
        }
      />
      {overview.isPending && (
        <div className={dashboard.loading} role="status">
          <span className="srOnly">Loading the dashboard…</span>
          <Skeleton variant="block" height="var(--space-16)" />
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      )}
      {overview.isError && (
        <Card>
          <ErrorState
            title="The dashboard could not be loaded"
            message="Your school's details could not be fetched. Check your connection and try again."
            onRetry={() => void overview.refetch()}
            retrying={overview.isFetching}
          />
        </Card>
      )}
      {data && <Widgets overview={data} />}
    </>
  );
}

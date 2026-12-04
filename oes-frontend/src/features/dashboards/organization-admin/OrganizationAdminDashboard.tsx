import { Link } from 'react-router';
import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ROLES } from '@/constants/roles';
import { ORGANIZATION_REVENUE_PATH } from '@/features/organization-revenue/paths';
import {
  useOrgDashboardOverview,
  useRefreshOrgDashboard,
} from '@/hooks/use-organization-dashboard-queries';
import { type OrgDashboardOverview, type OrgWidgetId } from '@/types/organization-dashboard';

import { DASHBOARDS } from '../dashboard-config';
import { formatInstant } from '../portal-admin/format';
import { ExamPerformanceWidget } from './components/ExamPerformanceWidget';
import { FilterBar } from './components/FilterBar';
import { ProctoringWidget } from './components/ProctoringWidget';
import { RegistrationsWidget } from './components/RegistrationsWidget';
import { SummaryWidget } from './components/SummaryWidget';
import { TopSchoolsWidget } from './components/TopSchoolsWidget';
import { type OrgWidgetProps } from './components/widget-props';
import { useOrgDashboardFilters } from './use-org-dashboard-filters';

import dashboard from '../portal-admin/components/dashboard.module.css';
import styles from './components/org-dashboard.module.css';

function Widgets({ overview }: { overview: OrgDashboardOverview }) {
  const { filters, update, reset } = useOrgDashboardFilters();
  const props = (id: OrgWidgetId): OrgWidgetProps => {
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
        <SummaryWidget {...props('summary')} />
        <RegistrationsWidget {...props('registrations')} />
        <ExamPerformanceWidget {...props('examPerformance')} />
        <TopSchoolsWidget {...props('topSchools')} />
        <ProctoringWidget {...props('proctoring')} />
      </div>
    </>
  );
}

/**
 * Organization Admin dashboard: schools, students, the registration funnel, exam performance,
 * top schools and proctoring across the admin's organization. The organization comes from the
 * session on the backend; the page never sends an organization id. The overview (organization,
 * filter options, which widgets exist) loads first; then every widget loads, fails and retries
 * on its own.
 */
export function OrganizationAdminDashboard() {
  const overview = useOrgDashboardOverview();
  const { refresh, refreshing } = useRefreshOrgDashboard();
  const data = overview.data;

  return (
    <>
      <PageHeader
        title={data ? data.organization.name : DASHBOARDS[ROLES.ORGANIZATION_ADMIN].title}
        description={
          data
            ? `Organization dashboard · ${data.organization.code}`
            : 'Schools, students, exams and results across your organization.'
        }
        actions={
          <div className={styles.headerActions}>
            {data && (
              <span className={styles.updatedAt}>
                Updated {formatInstant(data.generatedAt, data.timeZone)}
              </span>
            )}
            <Link to={ORGANIZATION_REVENUE_PATH}>Revenue</Link>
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
            message="Your organization's details could not be fetched. Check your connection and try again."
            onRetry={() => void overview.refetch()}
            retrying={overview.isFetching}
          />
        </Card>
      )}
      {data && <Widgets overview={data} />}
    </>
  );
}

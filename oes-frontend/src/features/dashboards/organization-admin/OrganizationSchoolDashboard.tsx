import { Link, useParams } from 'react-router';
import {
  ArrowLeft,
  ChartNoAxesColumn,
  CreditCard,
  ExternalLink,
  Filter,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { SCHOOL_PATHS } from '@/features/schools/paths';
import {
  useOrgDashboardOverview,
  useOrgSchoolDashboard,
} from '@/hooks/use-organization-dashboard-queries';
import { ApiError } from '@/services/api/api-error';
import { orgWidgetParams } from '@/services/organization-dashboard/organization-dashboard-service';
import { type OrgDashboardFilterId, type OrgSchoolDashboard } from '@/types/organization-dashboard';

import { DashboardWidget } from '../portal-admin/components/DashboardWidget';
import {
  formatAmounts,
  formatCount,
  formatInstant,
  formatPeriod,
  humanizeStatus,
} from '../portal-admin/format';
import { formatRate } from '../school-admin/format-rate';
import { FilterBar } from './components/FilterBar';
import { FunnelChart } from './components/FunnelChart';
import { ParticipationTable } from './components/ParticipationTable';
import { orgDashboardPath, useOrgDashboardFilters } from './use-org-dashboard-filters';

import dashboard from '../portal-admin/components/dashboard.module.css';
import styles from './components/org-dashboard.module.css';

/** The drill-down endpoint accepts the period, category, level and exam (the school is fixed). */
const SCHOOL_FILTERS: readonly OrgDashboardFilterId[] = [
  'period',
  'categoryId',
  'examLevelId',
  'examId',
];

const SETTLED_QUERY = { isPending: false, isError: false, error: null, isFetching: false } as const;
const noop = () => undefined;

function Sections({ data }: { data: OrgSchoolDashboard }) {
  const { students, registrations, payments, performance, proctoring } = data;
  const section = { query: { ...SETTLED_QUERY, refetch: noop } };
  return (
    <div className={dashboard.grid}>
      <DashboardWidget
        {...section}
        title="Students"
        icon={Users}
        description="Current figures for students whose school is this one."
      >
        <div className={dashboard.tiles}>
          <StatCard label="Students" value={formatCount(students.total)} tone="neutral" />
          <StatCard label="Active" value={formatCount(students.active)} tone="success" />
          <StatCard
            label="Pending payment"
            value={formatCount(students.pendingPayment)}
            tone="warning"
          />
          <StatCard label="Inactive" value={formatCount(students.inactive)} tone="neutral" />
        </div>
      </DashboardWidget>
      <DashboardWidget
        {...section}
        title="Registration funnel"
        icon={Filter}
        description="Students of this school who registered in the period, followed through."
        empty={
          (registrations.funnel[0]?.count ?? 0) === 0
            ? { title: 'No registrations in this period' }
            : null
        }
      >
        <FunnelChart stages={registrations.funnel} label="Registration funnel" />
      </DashboardWidget>
      <DashboardWidget
        {...section}
        title="Payments"
        icon={CreditCard}
        description="Payments by students of this school created in the period, by status."
        empty={payments.total === 0 ? { title: 'No payments in this period' } : null}
      >
        <div className={styles.tableScroll}>
          <table className={dashboard.table}>
            <caption className="srOnly">Payments by status</caption>
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col" className={styles.numeric}>
                  Payments
                </th>
                <th scope="col" className={styles.numeric}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {payments.byStatus.map((row) => (
                <tr key={row.status}>
                  <th scope="row">{humanizeStatus(row.status)}</th>
                  <td className={styles.numeric}>{formatCount(row.count)}</td>
                  <td className={styles.numeric}>{formatAmounts(row.amounts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DashboardWidget>
      <DashboardWidget
        {...section}
        title="Proctoring"
        icon={ShieldAlert}
        description="Warning and critical events, and flagged snapshots, in this school's attempts."
      >
        <div className={dashboard.tiles}>
          <StatCard
            label="Incidents"
            value={formatCount(proctoring.incidents)}
            tone={proctoring.incidents > 0 ? 'warning' : 'neutral'}
          />
          <StatCard
            label="Attempts with incidents"
            value={formatCount(proctoring.attemptsWithIncidents)}
            tone="neutral"
          />
          <StatCard
            label="Reviews pending"
            value={formatCount(proctoring.reviews.pending)}
            hint={`${formatCount(proctoring.reviews.reviewed)} reviewed`}
            tone={proctoring.reviews.pending > 0 ? 'warning' : 'neutral'}
          />
        </div>
      </DashboardWidget>
      <DashboardWidget
        {...section}
        title="Exam performance"
        icon={ChartNoAxesColumn}
        description="Exams starting in the period, with this school's registrations and results."
        empty={performance.totals.exams === 0 ? { title: 'No exams in this period' } : null}
        className={dashboard.wide}
      >
        <div className={dashboard.stack}>
          <div className={dashboard.tiles}>
            <StatCard
              label="Participation"
              value={formatRate(performance.totals.participationRate)}
              hint={`${formatCount(performance.totals.appeared)} of ${formatCount(performance.totals.registered)} appeared`}
              tone="primary"
            />
            <StatCard
              label="Pass rate"
              value={formatRate(performance.totals.passRate)}
              hint={`${formatCount(performance.totals.passed)} of ${formatCount(performance.totals.resultsPublished)} published`}
              tone="success"
            />
            <StatCard
              label="Average result"
              value={formatRate(performance.averagePercentage)}
              hint="Best published result per student and exam"
              tone="neutral"
            />
          </div>
          <ParticipationTable
            caption="By exam"
            rowHeader="Exam"
            rows={performance.byExam.map((exam) => ({
              ...exam,
              key: exam.examId,
              label: `${exam.title} (${exam.code}) · ${exam.levelName}`,
            }))}
          />
        </div>
      </DashboardWidget>
    </div>
  );
}

/**
 * One school's figures inside the Organization Admin dashboard. The school must belong to the
 * admin's organization (the backend answers 404 otherwise). The dashboard's filters come along
 * in the URL and the back link returns to the dashboard with them.
 */
export function OrganizationSchoolDashboard() {
  const { schoolId = '' } = useParams();
  const { filters, update, reset } = useOrgDashboardFilters();
  const overview = useOrgDashboardOverview();
  const query = useOrgSchoolDashboard(schoolId, orgWidgetParams(filters, SCHOOL_FILTERS));
  const data = query.data;
  const notFound = query.error instanceof ApiError && query.error.status === 404;

  return (
    <>
      <Link to={orgDashboardPath(filters)} className={styles.backLink}>
        <ArrowLeft aria-hidden="true" /> Back to the organization dashboard
      </Link>
      <PageHeader
        title={data ? data.school.name : 'School dashboard'}
        description={
          data
            ? [
                data.school.code,
                data.school.city,
                data.school.isActive ? null : 'Inactive school',
                `${formatPeriod(data.range)} (${data.timeZone})`,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        actions={
          <div className={styles.headerActions}>
            {data && (
              <span className={styles.updatedAt}>
                Updated {formatInstant(data.generatedAt, data.timeZone)}
              </span>
            )}
            {data && (
              <Link to={SCHOOL_PATHS.detail(data.school.id)}>
                School details <ExternalLink aria-hidden="true" size={14} />
              </Link>
            )}
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Refresh
            </Button>
          </div>
        }
      />
      {overview.data && (
        <FilterBar
          overview={overview.data}
          filters={filters}
          onChange={update}
          onReset={reset}
          showSchool={false}
        />
      )}
      {query.isPending && (
        <div className={dashboard.loading} role="status">
          <span className="srOnly">Loading the school dashboard…</span>
          <Skeleton variant="block" height="var(--space-16)" />
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      )}
      {query.isError && (
        <Card>
          {notFound ? (
            <ErrorState
              title="School not found"
              message="This school is not part of your organization, or it no longer exists."
            />
          ) : (
            <ErrorState
              title="The school dashboard could not be loaded"
              message={
                query.error instanceof ApiError
                  ? query.error.userMessage
                  : 'Check your connection and try again.'
              }
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          )}
        </Card>
      )}
      {data && <Sections data={data} />}
    </>
  );
}

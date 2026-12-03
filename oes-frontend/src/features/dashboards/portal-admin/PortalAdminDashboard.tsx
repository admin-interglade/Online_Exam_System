import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useDashboardOverview } from '@/hooks/use-admin-dashboard-queries';
import {
  type DashboardOverview,
  type DashboardWidgetId,
  type ReportingPeriod,
} from '@/types/admin-dashboard';

import { ExamsWidget } from './components/ExamsWidget';
import { PaymentsWidget } from './components/PaymentsWidget';
import { ProctoringWidget } from './components/ProctoringWidget';
import { RegistrationsWidget } from './components/RegistrationsWidget';
import { StudentsWidget } from './components/StudentsWidget';
import { BulkUploadsWidget, SystemAlertsWidget } from './components/UnavailableWidgets';
import { formatPeriod } from './format';
import { useDashboardRange } from './use-dashboard-range';

import styles from './components/dashboard.module.css';

const same = (a: ReportingPeriod, b: ReportingPeriod) => a.from === b.from && a.to === b.to;

function Widgets({ overview }: { overview: DashboardOverview }) {
  const { range, setRange } = useDashboardRange();
  const isAvailable = (id: DashboardWidgetId) => overview.widgets[id]?.available === true;
  const applied = range ?? overview.currentWeek;
  // The current week is the backend default: keep the URL clean and the cache key shared.
  const select = (next: ReportingPeriod | null) =>
    setRange(next && !same(next, overview.currentWeek) ? next : null);

  return (
    <>
      <Card className={styles.filterCard}>
        <div className={styles.filterRow}>
          <DateRangeFilter
            label="Reporting period"
            value={applied}
            onChange={select}
            maxDays={overview.maxRangeDays}
            max={overview.today.to}
            presets={[
              { id: 'today', label: 'Today', range: overview.today },
              { id: 'week', label: 'This week', range: overview.currentWeek },
            ]}
          />
          <p className={styles.activePeriod} aria-live="polite">
            Reporting period: <strong>{formatPeriod(applied)}</strong> ({overview.timeZone}).
            Applies to registrations and payments; the other sections show current totals.
          </p>
        </div>
      </Card>
      <div className={styles.grid}>
        <StudentsWidget available={isAvailable('students')} />
        <RegistrationsWidget available={isAvailable('registrations')} range={range} />
        <PaymentsWidget available={isAvailable('payments')} range={range} />
        <ProctoringWidget available={isAvailable('proctoring')} timeZone={overview.timeZone} />
        <ExamsWidget available={isAvailable('exams')} timeZone={overview.timeZone} />
        {isAvailable('bulkUploads') ? null : <BulkUploadsWidget />}
        {isAvailable('systemAlerts') ? null : <SystemAlertsWidget />}
      </div>
    </>
  );
}

/**
 * Portal Admin operations dashboard. The overview (time zone, reporting days, which widgets
 * exist) loads first; then every widget loads, fails and retries on its own.
 */
export function PortalAdminDashboard() {
  const overview = useDashboardOverview();

  return (
    <>
      <PageHeader
        title="Portal admin dashboard"
        description="Schools, students, registrations, payments, exams and review queues at a glance."
      />
      {overview.isPending && (
        <div className={styles.loading} role="status">
          <span className="srOnly">Loading the dashboard…</span>
          <Skeleton variant="block" height="var(--space-16)" />
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      )}
      {overview.isError && (
        <Card>
          <ErrorState
            title="The dashboard could not be loaded"
            message="Its settings could not be fetched. Check your connection and try again."
            onRetry={() => void overview.refetch()}
            retrying={overview.isFetching}
          />
        </Card>
      )}
      {overview.data && <Widgets overview={overview.data} />}
    </>
  );
}

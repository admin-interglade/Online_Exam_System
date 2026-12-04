import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useRevenueOptions } from '@/hooks/use-organization-revenue-queries';
import { revenueParams } from '@/services/organization-revenue/organization-revenue-service';
import { type RevenueFilters, type RevenueOptions } from '@/types/organization-revenue';

import {
  ByCategoryWidget,
  BySchoolWidget,
  PaymentModeWidget,
  PaymentStatusWidget,
} from './components/BreakdownWidgets';
import { RevenueFilterBar } from './components/RevenueFilterBar';
import { SummaryWidget } from './components/SummaryWidget';
import { TransactionsWidget } from './components/TransactionsWidget';
import { TrendsWidget } from './components/TrendsWidget';
import { DiscountsWidget, ReconciliationWidget } from './components/UnavailableWidgets';
import { readFilters, readSectionState, type SectionState, writeFilters } from './revenue-model';

import dashboard from '../dashboards/portal-admin/components/dashboard.module.css';

function Widgets({ options }: { options: RevenueOptions }) {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);
  const section = useMemo(() => readSectionState(params), [params]);
  const requestParams = useMemo(() => revenueParams(filters), [filters]);

  const apply = useCallback(
    (next: RevenueFilters) => {
      setParams((current) => writeFilters(current, next), { replace: true });
    },
    [setParams],
  );
  const setSection = useCallback(
    (next: Partial<SectionState>) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          for (const [key, value] of Object.entries(next)) {
            if (value === null) updated.delete(key);
            else updated.set(key, String(value));
          }
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const props = { options, filters, params: requestParams, section, setSection };
  return (
    <>
      <RevenueFilterBar options={options} filters={filters} onApply={apply} />
      <div className={dashboard.grid}>
        <SummaryWidget {...props} />
        <TrendsWidget {...props} />
        <BySchoolWidget {...props} />
        <ByCategoryWidget {...props} />
        <PaymentModeWidget {...props} />
        <PaymentStatusWidget {...props} />
        <DiscountsWidget {...props} />
        <TransactionsWidget {...props} />
        <ReconciliationWidget {...props} />
      </div>
    </>
  );
}

/**
 * Organization Admin revenue dashboard. The organization is the signed-in admin's, decided by
 * the backend. Filter options load first; then every widget loads, fails and retries on its own.
 */
export function OrganizationRevenuePage() {
  const options = useRevenueOptions();
  return (
    <>
      <PageHeader
        title="Revenue"
        description="Fees collected, refunded and outstanding across your schools."
      />
      {options.isPending && (
        <div className={dashboard.loading} role="status">
          <span className="srOnly">Loading revenue…</span>
          <Skeleton variant="block" height="var(--space-16)" />
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      )}
      {options.isError && (
        <Card>
          <ErrorState
            title="Revenue could not be loaded"
            message="The filter options could not be fetched. Check your connection and try again."
            onRetry={() => void options.refetch()}
            retrying={options.isFetching}
          />
        </Card>
      )}
      {options.data && <Widgets options={options.data} />}
    </>
  );
}

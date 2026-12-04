import { useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { type DateRange } from '@/components/inputs/date-range';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useRevenueReport } from '@/hooks/use-admin-payments';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

import { formatDateTime, formatMoney, monthRanges } from '../payment-management-model';

import styles from '../PaymentManagement.module.css';

/**
 * Revenue for a date range: gross collections, successful refunds, net collections, and pending
 * and failed refunds shown separately. Every figure is the backend's; nothing is added here.
 */
export function RevenueReportPage() {
  const months = monthRanges();
  const [range, setRange] = useState<DateRange>(months.thisMonth);
  const [cycleText, setCycleText] = useState('');
  const examCycleId = useDebouncedValue(cycleText).trim();
  const report = useRevenueReport({ from: range.from, to: range.to, examCycleId });
  const data = report.data;
  const money = (value: number | null) => (data ? formatMoney(value, data.currency) : '');

  return (
    <div className={styles.page}>
      <PageHeader
        title="Revenue report"
        description="Collections and refunds from verified payment records."
        actions={
          <Button
            variant="secondary"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            loading={report.isFetching && !report.isPending}
            disabled={report.isFetching}
            onClick={() => void report.refetch()}
          >
            Refresh
          </Button>
        }
      />

      <div className={styles.toolbar}>
        <DateRangeFilter
          label="Payment date"
          value={range}
          max={months.today}
          presets={[
            { id: 'this-month', label: 'This month', range: months.thisMonth },
            { id: 'last-month', label: 'Last month', range: months.lastMonth },
          ]}
          onChange={(next) => {
            setRange(next ?? months.thisMonth);
          }}
        />
        <TextInput
          label="Exam cycle ID"
          type="search"
          maxLength={64}
          value={cycleText}
          helperText="Leave empty for all exam cycles."
          onChange={(event) => {
            setCycleText(event.target.value);
          }}
        />
      </div>

      {report.isPending ? (
        <div className={styles.stats} aria-busy="true" aria-label="Loading revenue">
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      ) : report.isError ? (
        <ErrorState
          title="We couldn't load the revenue report"
          message={
            report.error.kind === 'forbidden'
              ? 'You do not have permission to view reports.'
              : report.error.kind === 'validation'
                ? 'Check the date range and try again.'
                : report.error.userMessage
          }
          onRetry={() => void report.refetch()}
          retrying={report.isFetching}
        />
      ) : (
        <>
          <section
            aria-label="Revenue summary"
            className={styles.stats}
            aria-busy={report.isFetching}
          >
            <StatCard label="Gross collections" value={money(data?.grossCollections ?? null)} />
            <StatCard
              label="Successful refunds"
              value={money(data?.successfulRefunds ?? null)}
              hint="Deducted from net collections"
            />
            <StatCard
              label="Net collections"
              value={money(data?.netCollections ?? null)}
              tone="success"
              highlighted
            />
            <StatCard
              label="Pending refunds"
              value={money(data?.pendingRefunds ?? null)}
              hint="Not deducted until the gateway confirms"
            />
            <StatCard
              label="Failed refunds"
              value={money(data?.failedRefunds ?? null)}
              hint="Not deducted"
            />
          </section>
          {report.isPlaceholderData && (
            <Alert status="info" title="Updating">
              Showing the previous figures while the new range loads.
            </Alert>
          )}
          <p className={styles.note}>
            {data?.from && data.to ? `Period ${data.from} to ${data.to}. ` : ''}
            Last updated {formatDateTime(new Date(report.dataUpdatedAt).toISOString())}.
          </p>
        </>
      )}
    </div>
  );
}

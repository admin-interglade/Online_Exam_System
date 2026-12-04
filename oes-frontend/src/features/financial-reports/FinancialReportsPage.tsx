import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useFinancialReportOptions } from '@/hooks/use-financial-reports-queries';
import { reportFilterParams } from '@/services/financial-reports/financial-reports-service';
import {
  type FinancialReportOptions,
  REPORT_TYPES,
  type ReportFilters,
  type ReportType,
} from '@/types/financial-reports';

import { ExportJobs } from './components/ExportJobs';
import { ExportPanel } from './components/ExportPanel';
import { ReportFilterBar } from './components/ReportFilterBar';
import { SchoolSummaryPreview, TransactionsPreview } from './components/ReportPreview';
import { REPORT_LABELS } from './labels';
import { DEFAULT_SORT, readReportState, type ReportState, writeReportState } from './report-model';

import styles from './FinancialReports.module.css';

function Reports({ options }: { options: FinancialReportOptions }) {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => readReportState(params), [params]);
  const requestParams = useMemo(
    () => reportFilterParams(state.report, state.filters),
    [state.report, state.filters],
  );
  const update = useCallback(
    (next: Partial<ReportState>) => {
      setParams((current) => writeReportState({ ...readReportState(current), ...next }), {
        replace: true,
      });
    },
    [setParams],
  );
  const info = options.reportTypes.find((item) => item.type === state.report);
  const previewProps = {
    report: state.report,
    params: requestParams,
    sort: state.sort,
    page: state.page,
    onSortChange: (sort: string) => {
      update({ sort, page: 1 });
    },
    onPageChange: (page: number) => {
      update({ page });
    },
  };

  return (
    <div className={styles.page}>
      <Card title="Report" description={info?.description}>
        <div className={styles.segmented} role="group" aria-label="Report type">
          {REPORT_TYPES.map((type: ReportType) => (
            <Button
              key={type}
              variant={type === state.report ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={type === state.report}
              onClick={() => {
                update({
                  report: type,
                  sort: DEFAULT_SORT[type],
                  page: 1,
                  filters: { ...state.filters, status: null },
                });
              }}
            >
              {REPORT_LABELS[type]}
            </Button>
          ))}
        </div>
      </Card>
      <ReportFilterBar
        report={state.report}
        options={options}
        filters={state.filters}
        onApply={(filters: ReportFilters) => {
          update({ filters, page: 1 });
        }}
      />
      <ExportPanel
        report={state.report}
        options={options}
        filters={state.filters}
        sort={state.sort}
      />
      {state.report === 'TRANSACTIONS' ? (
        <TransactionsPreview {...previewProps} />
      ) : (
        <SchoolSummaryPreview {...previewProps} />
      )}
      <section className={styles.stackLarge} aria-labelledby="recent-exports">
        <h2 id="recent-exports" className={styles.sectionTitle}>
          Recent exports
        </h2>
        <ExportJobs timeZone={options.timeZone} />
      </section>
    </div>
  );
}

/**
 * Organization Admin financial reports: preview a transaction report or a school-wise payment
 * summary, then export it as Excel, CSV or PDF. Figures follow the revenue dashboard's rules;
 * the organization is the signed-in admin's, decided by the backend.
 */
export function FinancialReportsPage() {
  const options = useFinancialReportOptions();
  return (
    <>
      <PageHeader
        title="Financial reports"
        description="Payment transactions and school-wise payment summaries, ready to export."
      />
      {options.isPending && (
        <div className={styles.loading} role="status">
          <span className="srOnly">Loading financial reports…</span>
          <Skeleton variant="block" height="var(--space-16)" />
          <Skeleton variant="block" height="var(--space-24)" />
        </div>
      )}
      {options.isError && (
        <Card>
          <ErrorState
            title="Financial reports could not be loaded"
            message="The report options could not be fetched. Check your connection and try again."
            onRetry={() => void options.refetch()}
            retrying={options.isFetching}
          />
        </Card>
      )}
      {options.data && <Reports options={options.data} />}
    </>
  );
}

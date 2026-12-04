import { useState } from 'react';
import { Link } from 'react-router';
import { RefreshCw, Scale } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useReconciliationRuns } from '@/hooks/use-payment-reconciliation';
import { type ReconciliationRun } from '@/types/payment-reconciliation';

import { RECONCILIATION_PATHS, RUN_RECONCILIATION_ACCESS } from '../access';
import { CodeBadge } from '../components/CodeBadge';
import {
  RunReconciliationAction,
  RunRequestAlert,
  type RunRequestOutcome,
} from '../components/RunReconciliationAction';
import { RunSummary } from '../components/RunSummary';
import {
  formatCount,
  formatDateTime,
  formatMoney,
  formatPeriod,
  loadErrorText,
  NOT_AVAILABLE,
  RUN_STATUS_TEXT,
} from '../reconciliation-model';

import styles from '../Reconciliation.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

const COLUMNS: DataTableColumn<ReconciliationRun>[] = [
  {
    id: 'run',
    header: 'Run',
    hideable: false,
    cell: (run) => (
      <Link to={RECONCILIATION_PATHS.run(run.id)} className={styles.reference}>
        {run.id}
      </Link>
    ),
  },
  { id: 'executedAt', header: 'Executed', cell: (run) => formatDateTime(run.executedAt) },
  {
    id: 'period',
    header: 'Period',
    cell: (run) => formatPeriod(run.periodStart, run.periodEnd),
  },
  {
    id: 'status',
    header: 'Status',
    cell: (run) => <CodeBadge value={run.status} table={RUN_STATUS_TEXT} />,
  },
  {
    id: 'processed',
    header: 'Processed',
    align: 'end',
    cell: (run) => formatCount(run.totals.processed),
  },
  {
    id: 'matched',
    header: 'Matched',
    align: 'end',
    cell: (run) => formatCount(run.totals.matched),
  },
  {
    id: 'mismatched',
    header: 'Mismatched',
    align: 'end',
    cell: (run) => formatCount(run.totals.mismatched),
  },
  {
    id: 'missing',
    header: 'Missing',
    align: 'end',
    cell: (run) => formatCount(run.totals.missing),
  },
  {
    id: 'unresolved',
    header: 'Unresolved',
    align: 'end',
    cell: (run) => formatCount(run.totals.unresolved),
  },
  {
    id: 'discrepancy',
    header: 'Amount discrepancy',
    align: 'end',
    cell: (run) =>
      run.amountDiscrepancy
        ? formatMoney(run.amountDiscrepancy.amount, run.amountDiscrepancy.currency)
        : NOT_AVAILABLE,
  },
  {
    id: 'issues',
    header: 'Errors / warnings',
    defaultHidden: true,
    cell: (run) => `${String(run.errors.length)} / ${String(run.warnings.length)}`,
  },
];

/**
 * Organization Admin reconciliation dashboard: runs in the backend's order (latest first), the
 * latest run's summary, unresolved discrepancies, and Run Reconciliation. Read-only otherwise.
 */
export function ReconciliationDashboardPage() {
  const can = useAccess();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[1]);
  const runs = useReconciliationRuns(page, pageSize);
  const [outcome, setOutcome] = useState<RunRequestOutcome | null>(null);

  const items = runs.data?.items ?? [];
  const latest = page === 1 ? items[0] : undefined;
  const inProgress = items.some((run) => run.status.known === 'IN_PROGRESS');
  const requestedRunId = outcome?.kind === 'accepted' ? outcome.result.runId : null;
  // A run was accepted but the list doesn't show it yet: say the results are not current.
  const stale =
    outcome?.kind === 'accepted' &&
    (requestedRunId === null
      ? runs.isFetching
      : page === 1 && !items.some((run) => run.id === requestedRunId));
  const loadError = runs.isError ? loadErrorText(runs.error, 'reconciliation runs') : null;
  const unresolved = latest?.totals.unresolved ?? null;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Payment reconciliation"
        description="Compare payment gateway transactions with OES payment records and investigate mismatches."
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={runs.isFetching && !runs.isPending}
              disabled={runs.isFetching}
              onClick={() => void runs.refetch()}
            >
              Refresh
            </Button>
            {can(RUN_RECONCILIATION_ACCESS) && (
              <RunReconciliationAction runInProgress={inProgress} onOutcome={setOutcome} />
            )}
          </>
        }
      />

      <div aria-live="polite" className={styles.messages}>
        {outcome && (
          <RunRequestAlert
            outcome={outcome}
            onDismiss={() => {
              setOutcome(null);
            }}
          />
        )}
        {stale && (
          <Alert status="info" title="Results not refreshed yet">
            The runs below do not include the new reconciliation yet. They update automatically.
          </Alert>
        )}
        {latest && unresolved !== null && unresolved > 0 && (
          <Alert
            status="warning"
            title={`${formatCount(unresolved)} unresolved ${unresolved === 1 ? 'discrepancy' : 'discrepancies'}`}
            action={<Link to={RECONCILIATION_PATHS.run(latest.id)}>Review mismatches</Link>}
          >
            The latest reconciliation found payments that need investigation.
          </Alert>
        )}
      </div>

      {latest && (
        <Card
          as="section"
          aria-label="Latest reconciliation"
          title="Latest reconciliation"
          actions={
            <Link to={RECONCILIATION_PATHS.run(latest.id)} className={styles.reference}>
              View mismatches
            </Link>
          }
        >
          <RunSummary run={latest} />
        </Card>
      )}

      <DataTable
        caption="Reconciliation runs, latest first"
        columns={COLUMNS}
        rows={items}
        getRowId={(run) => run.id}
        getRowLabel={(run) => `Run ${run.id}`}
        loading={runs.isPending || (runs.isPlaceholderData && runs.isFetching)}
        error={loadError ?? false}
        onRetry={() => void runs.refetch()}
        emptyState={
          <EmptyState
            icon={Scale}
            title="No reconciliation runs yet"
            description="Runs appear here after the daily reconciliation job or a manual run."
          />
        }
        pagination={
          runs.data?.page
            ? {
                page,
                pageSize,
                totalItems: runs.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: setPage,
                onPageSizeChange: (next) => {
                  setPageSize(next);
                  setPage(1);
                },
              }
            : undefined
        }
      />
      {runs.dataUpdatedAt > 0 && (
        <p className={styles.muted}>
          Last updated {formatDateTime(new Date(runs.dataUpdatedAt).toISOString())}
          {runs.isFetching ? ' · updating…' : ''}
        </p>
      )}
    </div>
  );
}

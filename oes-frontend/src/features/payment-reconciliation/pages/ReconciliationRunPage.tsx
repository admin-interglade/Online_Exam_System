import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, SearchCheck } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useReconciliationRun, useRunMismatches } from '@/hooks/use-payment-reconciliation';
import { type Mismatch } from '@/types/payment-reconciliation';

import { RECONCILIATION_PATHS } from '../access';
import { CodeBadge } from '../components/CodeBadge';
import { MismatchDetailsDrawer } from '../components/MismatchDetailsDrawer';
import { RunSummary } from '../components/RunSummary';
import {
  formatDateTime,
  formatMoney,
  INVESTIGATION_TEXT,
  isUnresolved,
  loadErrorText,
  MISMATCH_TYPE_TEXT,
  missingFromText,
  NOT_AVAILABLE,
  PAYMENT_STATUS_TEXT,
} from '../reconciliation-model';

import styles from '../Reconciliation.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/** One run: its summary (from the runs list) and the mismatches the backend found. */
export function ReconciliationRunPage() {
  const runId = useParams().runId ?? '';
  const { run, loading: runLoading } = useReconciliationRun(runId);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[1]);
  const mismatches = useRunMismatches(runId, page, pageSize);
  const [selected, setSelected] = useState<Mismatch | null>(null);

  const columns: DataTableColumn<Mismatch>[] = [
    {
      id: 'investigation',
      header: 'Investigation',
      hideable: false,
      cell: (item) => (
        <CodeBadge
          value={item.investigationStatus}
          table={INVESTIGATION_TEXT}
          srPrefix="Investigation status"
        />
      ),
    },
    {
      id: 'type',
      header: 'Mismatch type',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <CodeBadge value={item.type} table={MISMATCH_TYPE_TEXT} />
          {missingFromText(item.missingFrom) && (
            <span className={styles.muted}>{missingFromText(item.missingFrom)}</span>
          )}
        </span>
      ),
    },
    {
      id: 'internalReference',
      header: 'Internal reference',
      cell: (item) => (
        <span className={styles.reference}>{item.internalReference ?? NOT_AVAILABLE}</span>
      ),
    },
    {
      id: 'gatewayReference',
      header: 'Gateway reference',
      cell: (item) => (
        <span className={styles.reference}>{item.gatewayReference ?? NOT_AVAILABLE}</span>
      ),
    },
    {
      id: 'internalAmount',
      header: 'Internal amount',
      align: 'end',
      cell: (item) => formatMoney(item.internalAmount, item.currency),
    },
    {
      id: 'gatewayAmount',
      header: 'Gateway amount',
      align: 'end',
      cell: (item) => formatMoney(item.gatewayAmount, item.currency),
    },
    {
      id: 'currency',
      header: 'Currency',
      defaultHidden: true,
      cell: (item) => item.currency ?? NOT_AVAILABLE,
    },
    {
      id: 'internalStatus',
      header: 'Internal status',
      cell: (item) => <CodeBadge value={item.internalStatus} table={PAYMENT_STATUS_TEXT} />,
    },
    {
      id: 'gatewayStatus',
      header: 'Gateway status',
      cell: (item) => item.gatewayStatus ?? NOT_AVAILABLE,
    },
    { id: 'detectedAt', header: 'Detected', cell: (item) => formatDateTime(item.detectedAt) },
    {
      id: 'reason',
      header: 'Reason',
      defaultHidden: true,
      cell: (item) => item.reason ?? NOT_AVAILABLE,
    },
  ];

  const loadError = mismatches.isError ? loadErrorText(mismatches.error, 'mismatches') : null;
  const unresolvedOnPage = mismatches.data?.items.filter(isUnresolved).length ?? 0;

  return (
    <div className={styles.page}>
      <Link to={RECONCILIATION_PATHS.dashboard} className={styles.back}>
        <ArrowLeft aria-hidden="true" /> Back to reconciliation
      </Link>
      <PageHeader
        title={`Reconciliation run ${runId}`}
        description="Mismatches found by this run, as reported by the reconciliation job."
      />

      <Card as="section" aria-label="Run summary" title="Run summary">
        {run ? (
          <RunSummary run={run} />
        ) : runLoading ? (
          <Skeleton height="var(--size-dashboard-card-min)" />
        ) : (
          <p className={styles.muted}>
            The summary for this run is not in the recent runs list. Open it from the reconciliation
            dashboard to see its totals.
          </p>
        )}
      </Card>

      <DataTable
        caption={`Mismatches in run ${runId}`}
        columns={columns}
        rows={mismatches.data?.items ?? []}
        getRowId={(item) => item.id}
        getRowLabel={(item) =>
          `Mismatch ${item.internalReference ?? item.gatewayReference ?? item.id}`
        }
        loading={mismatches.isPending || (mismatches.isPlaceholderData && mismatches.isFetching)}
        error={loadError ?? false}
        onRetry={() => void mismatches.refetch()}
        toolbar={
          mismatches.data && mismatches.data.items.length > 0 ? (
            <p className={styles.muted} aria-live="polite">
              {unresolvedOnPage > 0
                ? `${String(unresolvedOnPage)} unresolved on this page. Open and under-review items are marked.`
                : 'Every mismatch on this page is resolved.'}
            </p>
          ) : undefined
        }
        rowActions={(item) => [
          {
            id: 'details',
            label: 'View details',
            onSelect: () => {
              setSelected(item);
            },
          },
        ]}
        emptyState={
          <EmptyState
            icon={SearchCheck}
            title="No mismatches found"
            description={
              run?.status.known === 'IN_PROGRESS'
                ? 'This run is still in progress. Mismatches appear here as they are found.'
                : 'Every gateway transaction in this run matched the OES payment records.'
            }
          />
        }
        pagination={
          mismatches.data?.page
            ? {
                page,
                pageSize,
                totalItems: mismatches.data.page.totalItems,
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

      <MismatchDetailsDrawer
        mismatch={selected}
        onClose={() => {
          setSelected(null);
        }}
      />
    </div>
  );
}

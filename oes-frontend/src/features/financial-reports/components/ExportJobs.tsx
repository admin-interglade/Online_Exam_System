import { Download, FileText, RotateCcw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { formatInstant } from '@/features/dashboards/portal-admin/format';
import {
  isRunning,
  useDownloadFinancialExport,
  useFinancialExports,
  useRetryFinancialExport,
} from '@/hooks/use-financial-reports-queries';
import { useNotify } from '@/hooks/use-notify';
import { isApiError } from '@/services/api/api-error';
import { type FinancialReportExport } from '@/types/financial-reports';

import {
  EXPORT_STATUS_LABELS,
  EXPORT_STATUS_TONES,
  formatBytes,
  NO_DATA,
  REPORT_LABELS,
} from '../labels';

import styles from '../FinancialReports.module.css';

/** Saves a Blob as a file through a temporary link. */
function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

function StatusCell({ item }: { item: FinancialReportExport }) {
  return (
    <span className={styles.stack}>
      <Badge tone={EXPORT_STATUS_TONES[item.status]} size="sm">
        {EXPORT_STATUS_LABELS[item.status]}
        {item.status === 'PROCESSING' ? ` ${String(item.progress)}%` : ''}
      </Badge>
      {isRunning(item) && (
        <progress
          className={styles.progress}
          max={100}
          value={item.progress}
          aria-label={`${item.reference} progress`}
        />
      )}
      {item.status === 'FAILED' && item.error && (
        <span className={styles.errorText}>{item.error.message}</span>
      )}
      {item.status === 'EXPIRED' && (
        <span className={styles.muted}>The file was deleted. Export the report again.</span>
      )}
    </span>
  );
}

/**
 * The organization's recent exports (every Organization Admin sees them, with who asked).
 * Polls while one is queued or generating. Downloads go through the API, which checks the
 * organization and the expiry again.
 */
export function ExportJobs({ timeZone }: { timeZone: string }) {
  const exports = useFinancialExports();
  const download = useDownloadFinancialExport();
  const retry = useRetryFinancialExport();
  const notify = useNotify();

  const startDownload = (item: FinancialReportExport) => {
    download.mutate(item.id, {
      onSuccess: (blob) => {
        saveBlob(blob, item.fileName ?? `${item.reference}.${item.format.toLowerCase()}`);
      },
      onError: (error) => {
        if (isApiError(error) && error.status === 410) {
          notify.error(`${item.reference} has expired and its file was deleted. Export it again.`);
        } else if (isApiError(error) && error.status === 409) {
          notify.error(`${item.reference} is not ready to download yet.`);
        } else {
          notify.apiError(error);
        }
      },
    });
  };

  const columns: DataTableColumn<FinancialReportExport>[] = [
    {
      id: 'report',
      header: 'Report',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{REPORT_LABELS[item.reportType]}</span>
          <span className={styles.muted}>
            {item.reference} · {item.format} · {item.period.from} to {item.period.to}
          </span>
        </span>
      ),
    },
    {
      id: 'requested',
      header: 'Requested',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{formatInstant(item.requestedAt, timeZone)}</span>
          <span className={styles.muted}>{item.requestedBy.name ?? 'Former user'}</span>
        </span>
      ),
    },
    { id: 'status', header: 'Status', cell: (item) => <StatusCell item={item} /> },
    {
      id: 'rows',
      header: 'Rows',
      align: 'end',
      cell: (item) => (item.rowCount === null ? NO_DATA : item.rowCount.toLocaleString('en-IN')),
    },
    { id: 'size', header: 'Size', align: 'end', cell: (item) => formatBytes(item.sizeBytes) },
    {
      id: 'expiresAt',
      header: 'Available until',
      cell: (item) =>
        item.status === 'COMPLETED' && item.expiresAt
          ? formatInstant(item.expiresAt, timeZone)
          : NO_DATA,
    },
    {
      id: 'actions',
      header: 'Actions',
      hideable: false,
      cell: (item) => {
        if (item.downloadAvailable) {
          return (
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<Download aria-hidden="true" />}
              loading={download.isPending && download.variables === item.id}
              disabled={download.isPending}
              aria-label={`Download ${item.reference}`}
              onClick={() => {
                startDownload(item);
              }}
            >
              Download
            </Button>
          );
        }
        if (item.canRetry) {
          return (
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<RotateCcw aria-hidden="true" />}
              loading={retry.isPending && retry.variables === item.id}
              disabled={retry.isPending}
              aria-label={`Retry ${item.reference}`}
              onClick={() => {
                retry.mutate(item.id, {
                  onSuccess: (job) => {
                    notify.success(`${job.reference} is being generated again.`);
                  },
                  onError: (error) => {
                    notify.apiError(error);
                  },
                });
              }}
            >
              Retry
            </Button>
          );
        }
        return NO_DATA;
      },
    },
  ];

  return (
    <DataTable
      caption="Recent exports"
      columns={columns}
      rows={exports.data ?? []}
      getRowId={(item) => item.id}
      getRowLabel={(item) => item.reference}
      loading={exports.isPending}
      error={exports.isError ? 'The exports could not be loaded.' : false}
      onRetry={() => void exports.refetch()}
      emptyState={
        <EmptyState
          icon={FileText}
          title="No exports yet"
          description="Exports appear here with their progress and download."
        />
      }
    />
  );
}

import { useState } from 'react';
import { Download, FileDown, FileText } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useNotify } from '@/hooks/use-notify';
import {
  useCreatePerformanceExport,
  useDownloadPerformanceExport,
  usePerformanceExports,
} from '@/hooks/use-school-performance-queries';
import {
  EXPORT_FORMATS,
  EXPORT_TYPES,
  type ExportFormat,
  type ExportType,
  type PerformanceExport,
  type PerformanceOptions,
} from '@/types/school-performance';

import {
  EXPORT_LABELS,
  EXPORT_STATUS_LABELS,
  EXPORT_STATUS_TONES,
  exportRequest,
  formatBytes,
  formatInstant,
  NO_DATA,
  type PerformanceState,
} from '../performance-model';

import styles from '../SchoolPerformance.module.css';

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

interface ExportPanelProps {
  options: PerformanceOptions;
  state: PerformanceState;
}

/**
 * Exports: start an XLSX or CSV export of the ranking, the comparison or the section heatmap with
 * the current filters, follow its progress (polled while generating) and download it while it is
 * kept. Each file holds the same figures as the screen, plus the filters and definitions.
 */
export function ExportPanel({ options, state }: ExportPanelProps) {
  const exports = usePerformanceExports();
  const create = useCreatePerformanceExport();
  const download = useDownloadPerformanceExport();
  const notify = useNotify();
  const [type, setType] = useState<ExportType>('RANKING');
  const [format, setFormat] = useState<ExportFormat>('XLSX');
  const prepared = exportRequest(type, format, state, options.compare);
  const problem = 'problem' in prepared ? prepared.problem : null;

  const columns: DataTableColumn<PerformanceExport>[] = [
    {
      id: 'report',
      header: 'Report',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{EXPORT_LABELS[item.reportType]}</span>
          <span className={styles.muted}>{item.format}</span>
        </span>
      ),
    },
    {
      id: 'requestedAt',
      header: 'Requested',
      cell: (item) => formatInstant(item.requestedAt, options.timeZone),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <span className={styles.stack}>
          <Badge tone={EXPORT_STATUS_TONES[item.status]} size="sm">
            {EXPORT_STATUS_LABELS[item.status]}
          </Badge>
          {item.error && <span className={styles.errorText}>{item.error.message}</span>}
        </span>
      ),
    },
    {
      id: 'rows',
      header: 'Rows',
      align: 'end',
      cell: (item) => (item.rowCount === null ? NO_DATA : item.rowCount.toLocaleString('en-IN')),
    },
    { id: 'size', header: 'Size', align: 'end', cell: (item) => formatBytes(item.sizeBytes) },
    {
      id: 'download',
      header: 'Download',
      hideable: false,
      cell: (item) =>
        item.downloadAvailable ? (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Download aria-hidden="true" />}
            loading={download.isPending && download.variables === item.id}
            disabled={download.isPending}
            aria-label={`Download ${EXPORT_LABELS[item.reportType]} ${item.format}`}
            onClick={() => {
              download.mutate(item.id, {
                onSuccess: (blob) => {
                  saveBlob(blob, item.fileName ?? `report.${item.format.toLowerCase()}`);
                },
              });
            }}
          >
            Download
          </Button>
        ) : (
          NO_DATA
        ),
    },
  ];

  return (
    <div className={styles.stackLarge}>
      <Card
        title="New export"
        description="Uses the filters above (and the schools chosen in Compare schools). Files are kept for 24 hours."
      >
        <form
          className={styles.exportForm}
          aria-label="New export"
          onSubmit={(event) => {
            event.preventDefault();
            if (!('request' in prepared)) return;
            create.mutate(prepared.request, {
              onSuccess: () => {
                notify.success(`${EXPORT_LABELS[type]} (${format}) is being prepared.`);
              },
            });
          }}
        >
          <Select
            label="Report"
            options={EXPORT_TYPES.map((item) => ({ value: item, label: EXPORT_LABELS[item] }))}
            value={type}
            onChange={(value) => {
              if (value) setType(value as ExportType);
            }}
            error={problem ?? undefined}
          />
          <Select
            label="Format"
            options={EXPORT_FORMATS.map((item) => ({
              value: item,
              label: item === 'XLSX' ? 'Excel (.xlsx)' : 'CSV (.csv)',
            }))}
            value={format}
            onChange={(value) => {
              if (value) setFormat(value as ExportFormat);
            }}
          />
          <Button
            type="submit"
            leadingIcon={<FileDown aria-hidden="true" />}
            loading={create.isPending}
            disabled={create.isPending || problem !== null}
          >
            Create export
          </Button>
        </form>
      </Card>

      <DataTable
        caption="Recent exports"
        columns={columns}
        rows={exports.data ?? []}
        getRowId={(item) => item.id}
        getRowLabel={(item) => `${EXPORT_LABELS[item.reportType]} ${item.format}`}
        loading={exports.isPending}
        error={exports.isError ? 'The exports could not be loaded.' : false}
        onRetry={() => void exports.refetch()}
        emptyState={
          <EmptyState
            icon={FileText}
            title="No exports yet"
            description="Exports you create appear here with their progress and download."
          />
        }
      />
    </div>
  );
}

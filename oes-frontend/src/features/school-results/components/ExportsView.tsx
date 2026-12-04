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
  useCreateExport,
  useDownloadExport,
  useReportExports,
} from '@/hooks/use-school-results-queries';
import { exportRequest } from '@/services/school-results/school-results-service';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  REPORT_TYPES,
  type ReportExport,
  type ReportType,
  type SchoolResultsFilters,
  type SchoolResultsOptions,
  type SortSpec,
} from '@/types/school-results';

import {
  EXPORT_STATUS_LABELS,
  EXPORT_STATUS_TONES,
  formatBytes,
  formatInstant,
  NO_DATA,
  REPORT_LABELS,
} from '../labels';

import styles from '../SchoolResults.module.css';

interface ExportsViewProps {
  options: SchoolResultsOptions;
  filters: SchoolResultsFilters;
  sort: readonly SortSpec[];
}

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

/**
 * Export reports: start an XLSX or PDF export with the current filters, follow its progress
 * (polled while generating) and download it while it is kept. Downloads go through the API,
 * which checks the school again.
 */
export function ExportsView({ options, filters, sort }: ExportsViewProps) {
  const exports = useReportExports();
  const create = useCreateExport();
  const download = useDownloadExport();
  const notify = useNotify();
  const [reportType, setReportType] = useState<ReportType>('RESULTS');
  const [format, setFormat] = useState<ExportFormat>('XLSX');
  const needsExam = reportType === 'SECTION_PERFORMANCE' && filters.examId === null;

  const columns: DataTableColumn<ReportExport>[] = [
    {
      id: 'report',
      header: 'Report',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{REPORT_LABELS[item.reportType]}</span>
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
      id: 'expiresAt',
      header: 'Available until',
      cell: (item) =>
        item.status === 'COMPLETED' ? formatInstant(item.expiresAt, options.timeZone) : NO_DATA,
    },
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
            aria-label={`Download ${REPORT_LABELS[item.reportType]} ${item.format}`}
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
        description={`Uses the filters above. Files are kept for ${String(
          options.exportLimits.retentionHours,
        )} hours; an export holds up to ${options.exportLimits.maxRows.XLSX.toLocaleString(
          'en-IN',
        )} rows (XLSX) or ${options.exportLimits.maxRows.PDF.toLocaleString('en-IN')} rows (PDF).`}
      >
        <form
          className={styles.exportForm}
          aria-label="New export"
          onSubmit={(event) => {
            event.preventDefault();
            if (needsExam) return;
            create.mutate(exportRequest(reportType, format, filters, sort), {
              onSuccess: () => {
                notify.success(`${REPORT_LABELS[reportType]} (${format}) is being prepared.`);
              },
            });
          }}
        >
          <Select
            label="Report"
            options={REPORT_TYPES.map((type) => ({ value: type, label: REPORT_LABELS[type] }))}
            value={reportType}
            onChange={(value) => {
              if (value) setReportType(value as ReportType);
            }}
            error={
              needsExam ? 'Choose an exam in the filters to export section performance.' : undefined
            }
          />
          <Select
            label="Format"
            options={EXPORT_FORMATS.map((item) => ({
              value: item,
              label: item === 'XLSX' ? 'Excel (.xlsx)' : 'PDF (.pdf)',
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
            disabled={create.isPending || needsExam}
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
        getRowLabel={(item) => `${REPORT_LABELS[item.reportType]} ${item.format}`}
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

import { useState } from 'react';
import { FileDown } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { Select } from '@/components/inputs/Select';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { humanizeStatus } from '@/features/dashboards/portal-admin/format';
import { formatMethod, PURPOSE_LABELS } from '@/features/organization-revenue/format';
import { useCreateFinancialExport } from '@/hooks/use-financial-reports-queries';
import { useNotify } from '@/hooks/use-notify';
import { exportRequest } from '@/services/financial-reports/financial-reports-service';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  type FinancialReportOptions,
  type ReportFilters,
  type ReportType,
} from '@/types/financial-reports';

import { FORMAT_LABELS, REPORT_LABELS } from '../labels';

import styles from '../FinancialReports.module.css';

interface ExportPanelProps {
  report: ReportType;
  options: FinancialReportOptions;
  filters: ReportFilters;
  sort: string;
}

/** What the export will contain, in words, for the confirmation step. */
function describeFilters(options: FinancialReportOptions, filters: ReportFilters): string[] {
  const period = filters.range ?? options.defaultPeriod;
  const lines = [
    `Period: ${period.from} to ${period.to} (${options.timeZone})`,
    `Fee type: ${PURPOSE_LABELS[filters.purpose ?? options.defaultPurpose]}`,
    `Currency: ${filters.currency ?? options.defaultCurrency}`,
  ];
  const school = options.schools.find((item) => item.id === filters.schoolId);
  if (school) lines.push(`School: ${school.name} (${school.code})`);
  if (filters.categoryId === 'UNASSIGNED') lines.push('Category: no category yet');
  const category = options.categories.find((item) => item.id === filters.categoryId);
  if (category) lines.push(`Category: ${category.name}`);
  if (filters.method) lines.push(`Payment method: ${formatMethod(filters.method)}`);
  if (filters.status) lines.push(`Payment status: ${humanizeStatus(filters.status)}`);
  return lines;
}

/**
 * Starts an export of the report on screen. The confirmation lists exactly what will be
 * exported; the request id is fixed when the dialog opens, so a repeated confirm (double click,
 * retry after a timeout) returns the same job instead of making a second file.
 */
export function ExportPanel({ report, options, filters, sort }: ExportPanelProps) {
  const create = useCreateFinancialExport();
  const notify = useNotify();
  const [format, setFormat] = useState<ExportFormat>('XLSX');
  const [requestId, setRequestId] = useState<string | null>(null);
  const limits = new Map(options.formats.map((item) => [item.format, item.maxRows]));
  const maxRows = limits.get(format);

  return (
    <Card
      title="Export"
      description={`Exports use the filters and sort above. Files are kept for ${String(
        options.retentionDays,
      )} days.`}
    >
      <div className={styles.exportForm}>
        <Select
          label="Format"
          options={EXPORT_FORMATS.map((item) => ({ value: item, label: FORMAT_LABELS[item] }))}
          value={format}
          onChange={(value) => {
            if (value) setFormat(value as ExportFormat);
          }}
          helperText={
            maxRows === undefined
              ? undefined
              : `Up to ${maxRows.toLocaleString('en-IN')} rows in this format.`
          }
        />
        <Button
          leadingIcon={<FileDown aria-hidden="true" />}
          onClick={() => {
            setRequestId(crypto.randomUUID());
          }}
        >
          Export {REPORT_LABELS[report].toLowerCase()}
        </Button>
      </div>
      <p className={styles.muted}>{options.scheduling.message}</p>

      <ConfirmDialog
        open={requestId !== null}
        title={`Export ${REPORT_LABELS[report].toLowerCase()} as ${format}?`}
        description={
          <span className={styles.stack}>
            <span>The file is generated in the background and listed under Recent exports.</span>
            <ul className={styles.notes}>
              {describeFilters(options, filters).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <span>
              It contains student names and payment details: store and share it carefully.
            </span>
          </span>
        }
        confirmLabel="Start export"
        onCancel={() => {
          setRequestId(null);
        }}
        onConfirm={async () => {
          if (!requestId) return;
          const job = await create.mutateAsync(
            exportRequest(report, format, filters, sort, requestId),
          );
          setRequestId(null);
          notify.success(`Export ${job.reference} is being prepared.`);
        }}
        onError={(error) => {
          notify.apiError(error);
        }}
      />
    </Card>
  );
}

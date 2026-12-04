import { FileDown } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { useNotify } from '@/hooks/use-notify';
import { useCreateExport } from '@/hooks/use-school-results-queries';
import { exportRequest } from '@/services/school-results/school-results-service';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  type ReportType,
  type SchoolResultsFilters,
  type SortSpec,
} from '@/types/school-results';

import { REPORT_LABELS } from '../labels';

import styles from '../SchoolResults.module.css';

interface ExportButtonsProps {
  reportType: ReportType;
  filters: SchoolResultsFilters;
  sort?: readonly SortSpec[];
  /** Why exporting is not possible yet (e.g. no exam chosen); disables the buttons. */
  disabledReason?: string | null;
  /** Called once the export is queued (e.g. to open the Export reports section). */
  onQueued: () => void;
}

/**
 * "Export XLSX" / "Export PDF" for the section on screen, with its current filters. The file is
 * generated in the background; the Export reports section shows its progress and the download.
 */
export function ExportButtons({
  reportType,
  filters,
  sort,
  disabledReason = null,
  onQueued,
}: ExportButtonsProps) {
  const create = useCreateExport();
  const notify = useNotify();
  const pendingFormat = create.isPending ? create.variables.format : null;

  const start = (format: ExportFormat) => {
    create.mutate(exportRequest(reportType, format, filters, sort), {
      onSuccess: () => {
        notify.success(
          `${REPORT_LABELS[reportType]} (${format}) is being prepared. It appears under Export reports when ready.`,
        );
        onQueued();
      },
    });
  };

  return (
    <div className={styles.inline}>
      {EXPORT_FORMATS.map((format) => (
        <Button
          key={format}
          variant="secondary"
          size="sm"
          leadingIcon={<FileDown aria-hidden="true" />}
          loading={pendingFormat === format}
          disabled={create.isPending || disabledReason !== null}
          title={disabledReason ?? undefined}
          onClick={() => {
            start(format);
          }}
        >
          Export {format}
        </Button>
      ))}
    </div>
  );
}

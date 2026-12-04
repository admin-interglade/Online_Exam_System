import {
  type ExportFormat,
  type ExportStatus,
  type ReportType,
} from '@/types/financial-reports';
import { type Tone } from '@/types/ui';

export const REPORT_LABELS: Record<ReportType, string> = {
  TRANSACTIONS: 'Transactions',
  SCHOOL_PAYMENT_SUMMARY: 'School-wise payment summary',
};

export const FORMAT_LABELS: Record<ExportFormat, string> = {
  XLSX: 'Excel (.xlsx)',
  CSV: 'CSV (.csv)',
  PDF: 'PDF (.pdf)',
};

export const EXPORT_STATUS_LABELS: Record<ExportStatus, string> = {
  QUEUED: 'Queued',
  PROCESSING: 'Generating',
  COMPLETED: 'Ready',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
};

export const EXPORT_STATUS_TONES: Record<ExportStatus, Tone> = {
  QUEUED: 'neutral',
  PROCESSING: 'info',
  COMPLETED: 'success',
  FAILED: 'error',
  EXPIRED: 'neutral',
};

export const NO_DATA = '—';

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return NO_DATA;
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} KB`;
  return `${number.format(bytes / (1024 * 1024))} MB`;
}

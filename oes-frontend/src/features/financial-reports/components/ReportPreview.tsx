import { FileSearch } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import {
  formatCount,
  formatPeriod,
  humanizeStatus,
} from '@/features/dashboards/portal-admin/format';
import { formatMethod, formatMoney } from '@/features/organization-revenue/format';
import {
  useSchoolSummaryPreview,
  useTransactionPreview,
} from '@/hooks/use-financial-reports-queries';
import { type ReportParams } from '@/services/financial-reports/financial-reports-service';
import {
  type ReportColumn,
  type ReportType,
  type SchoolSummaryRow,
  type TransactionRow,
} from '@/types/financial-reports';
import { type PaymentStatus } from '@/types/organization-revenue';
import { type Tone } from '@/types/ui';
import { formatZonedDateTime } from '@/utils/date-time';

import { NO_DATA } from '../labels';
import { fromSortState, toSortState } from '../report-model';

import styles from '../FinancialReports.module.css';

export const PREVIEW_PAGE_SIZE = 25;

const STATUS_TONES: Record<PaymentStatus, Tone> = {
  CREATED: 'warning',
  PENDING: 'warning',
  SUCCEEDED: 'success',
  PARTIALLY_REFUNDED: 'success',
  REFUNDED: 'neutral',
  FAILED: 'error',
  CANCELLED: 'error',
};

interface PreviewProps {
  report: ReportType;
  params: ReportParams;
  sort: string;
  page: number;
  onSortChange: (sort: string) => void;
  onPageChange: (page: number) => void;
}

/** Columns the platform does not record: listed with the reason, never shown as zero. */
function NotRecorded({ columns }: { columns: readonly ReportColumn[] }) {
  const missing = columns.filter(
    (column): column is Extract<ReportColumn, { available: false }> => !column.available,
  );
  if (missing.length === 0) return null;
  return (
    <Alert status="info" title="Some report columns are not available">
      <ul className={styles.notes}>
        {missing.map((column) => (
          <li key={column.key}>
            <strong>{column.header}</strong>: {column.message}
          </li>
        ))}
      </ul>
      <p className={styles.muted}>These columns are left blank in exported files.</p>
    </Alert>
  );
}

function Totals({ items }: { items: readonly [string, string][] }) {
  return (
    <dl className={styles.totals} aria-label="Report totals">
      {items.map(([label, value]) => (
        <div key={label} className={styles.total}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const empty = (
  <EmptyState
    icon={FileSearch}
    title="No payments match these filters"
    description="Change the period or filters to see payments."
  />
);

export function TransactionsPreview({
  params,
  sort,
  page,
  onSortChange,
  onPageChange,
}: PreviewProps) {
  const query = useTransactionPreview({ ...params, sort, page, pageSize: PREVIEW_PAGE_SIZE }, true);
  const data = query.data;
  const timeZone = data?.timeZone ?? 'UTC';

  const columns: DataTableColumn<TransactionRow>[] = [
    {
      id: 'transaction',
      header: 'Transaction',
      hideable: false,
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.mono}>{row.gatewayTransactionId ?? NO_DATA}</span>
          <span className={styles.muted}>{row.paymentId.slice(0, 8)}</span>
        </span>
      ),
    },
    { id: 'studentName', header: 'Student', sortable: true, cell: (row) => row.student.name },
    {
      id: 'schoolName',
      header: 'School',
      sortable: true,
      cell: (row) => (row.school ? `${row.school.name} (${row.school.code})` : NO_DATA),
    },
    { id: 'category', header: 'Category', cell: (row) => row.category?.name ?? NO_DATA },
    {
      id: 'method',
      header: 'Payment mode',
      cell: (row) => `Online · ${formatMethod(row.method)}`,
    },
    {
      id: 'amount',
      header: 'Amount',
      sortable: true,
      align: 'end',
      cell: (row) => formatMoney(row.amount, row.currency),
    },
    {
      id: 'paid',
      header: 'Paid',
      align: 'end',
      cell: (row) => formatMoney(row.paidAmount, row.currency),
    },
    {
      id: 'refunded',
      header: 'Refunded',
      align: 'end',
      cell: (row) => formatMoney(row.refundedAmount, row.currency),
    },
    {
      id: 'net',
      header: 'Net',
      align: 'end',
      cell: (row) => formatMoney(row.netAmount, row.currency),
    },
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      cell: (row) => (
        <Badge size="sm" tone={STATUS_TONES[row.status]}>
          {humanizeStatus(row.status)}
        </Badge>
      ),
    },
    {
      id: 'transactionDate',
      header: 'Date',
      sortable: true,
      cell: (row) => formatZonedDateTime(row.transactionDate, timeZone),
    },
    {
      id: 'refundDate',
      header: 'Refund date',
      defaultHidden: true,
      cell: (row) => (row.lastRefundAt ? formatZonedDateTime(row.lastRefundAt, timeZone) : NO_DATA),
    },
  ];

  return (
    <Card
      title="Preview"
      description={
        data
          ? `${formatPeriod(data.period)} · ${data.currency}. Transaction date: paid time for collected payments, otherwise when the payment was created.`
          : undefined
      }
    >
      <div className={styles.stackLarge}>
        {data && (
          <Totals
            items={[
              ['Transactions', formatCount(data.totals.count)],
              ['Amount', formatMoney(data.totals.amount, data.currency)],
              ['Paid (collected)', formatMoney(data.totals.paidAmount, data.currency)],
              ['Refunded to date', formatMoney(data.totals.refundedAmount, data.currency)],
              ['Net', formatMoney(data.totals.netAmount, data.currency)],
            ]}
          />
        )}
        {data && <NotRecorded columns={data.columns} />}
        <DataTable
          caption="Transactions preview"
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(row) => row.paymentId}
          getRowLabel={(row) => `${row.student.name} ${row.amount}`}
          sort={toSortState(sort)}
          onSortChange={(next) => {
            onSortChange(fromSortState('TRANSACTIONS', next));
          }}
          pagination={
            data
              ? {
                  page: data.page.page,
                  pageSize: data.page.pageSize,
                  totalItems: data.page.totalItems,
                  onPageChange,
                }
              : undefined
          }
          loading={query.isPending}
          error={query.isError ? 'The preview could not be loaded.' : false}
          onRetry={() => void query.refetch()}
          emptyState={empty}
        />
        <p className={styles.muted}>
          Refunded to date counts everything refunded on these payments so far. The revenue
          dashboard counts refunds on their own refund date, so the two can differ.
        </p>
      </div>
    </Card>
  );
}

export function SchoolSummaryPreview({ params, sort, onSortChange }: PreviewProps) {
  const query = useSchoolSummaryPreview({ ...params, sort }, true);
  const data = query.data;
  const currency = data?.currency ?? 'INR';
  const money = (value: string) => formatMoney(value, currency);

  const columns: DataTableColumn<SchoolSummaryRow>[] = [
    {
      id: 'schoolName',
      header: 'School',
      sortable: true,
      hideable: false,
      cell: (row) =>
        row.school ? (
          <span className={styles.stack}>
            <span>{row.school.name}</span>
            <span className={styles.muted}>{row.school.code}</span>
          </span>
        ) : (
          <span className={styles.muted}>Students without a school</span>
        ),
    },
    {
      id: 'paymentCount',
      header: 'Payments',
      align: 'end',
      cell: (row) => formatCount(row.paymentCount),
    },
    {
      id: 'collectedCount',
      header: 'Collected',
      sortable: true,
      align: 'end',
      cell: (row) => formatCount(row.collectedCount),
    },
    {
      id: 'gross',
      header: 'Amount paid',
      sortable: true,
      align: 'end',
      cell: (row) => money(row.gross),
    },
    {
      id: 'refunds',
      header: 'Refunds',
      sortable: true,
      align: 'end',
      cell: (row) => money(row.refunds),
    },
    { id: 'net', header: 'Net', sortable: true, align: 'end', cell: (row) => money(row.net) },
    {
      id: 'pendingAmount',
      header: 'Pending',
      sortable: true,
      align: 'end',
      cell: (row) => `${money(row.pendingAmount)} (${formatCount(row.pendingCount)})`,
    },
    {
      id: 'failedAmount',
      header: 'Failed',
      align: 'end',
      cell: (row) => `${money(row.failedAmount)} (${formatCount(row.failedCount)})`,
    },
  ];

  return (
    <Card
      title="Preview"
      description={data ? `${formatPeriod(data.period)} · ${data.currency}` : undefined}
    >
      <div className={styles.stackLarge}>
        {data && (
          <Alert status="warning" title="This is a payment summary, not an invoice report">
            {data.invoices.message}
          </Alert>
        )}
        {data && (
          <Totals
            items={[
              ['Payments', formatCount(data.totals.paymentCount)],
              ['Amount paid', money(data.totals.gross)],
              ['Refunds', money(data.totals.refunds)],
              ['Net', money(data.totals.net)],
              ['Pending', money(data.totals.pendingAmount)],
            ]}
          />
        )}
        {data && <NotRecorded columns={data.columns} />}
        <DataTable
          caption="School-wise payment summary preview"
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(row) => row.school?.id ?? 'no-school'}
          getRowLabel={(row) => row.school?.name ?? 'Students without a school'}
          sort={toSortState(sort)}
          onSortChange={(next) => {
            onSortChange(fromSortState('SCHOOL_PAYMENT_SUMMARY', next));
          }}
          loading={query.isPending}
          error={query.isError ? 'The preview could not be loaded.' : false}
          onRetry={() => void query.refetch()}
          emptyState={empty}
        />
        <p className={styles.muted}>
          Amount paid, refunds and net use the revenue dashboard&apos;s rules: payments by paid
          date, refunds by refund date.
        </p>
      </div>
    </Card>
  );
}

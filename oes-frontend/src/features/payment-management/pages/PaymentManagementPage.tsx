import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Search, Wallet } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { type DateRange } from '@/components/inputs/date-range';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useAdminPayments } from '@/hooks/use-admin-payments';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  type AdminPaymentQuery,
  type AdminPaymentStatus,
  type AdminPaymentSummary,
  type PaymentRefundStatus,
} from '@/types/admin-payments';

import { PAYMENT_MANAGEMENT_PATHS, REFUND_ACCESS, REVENUE_REPORT_ACCESS } from '../access';
import { StatusBadge } from '../components/StatusBadge';
import {
  formatDateTime,
  formatMoney,
  monthRanges,
  PAYMENT_REFUND_STATUS_TEXT,
  PAYMENT_STATUS_OPTIONS,
  PAYMENT_STATUS_TEXT,
  REFUND_STATUS_OPTIONS,
} from '../payment-management-model';

import styles from '../PaymentManagement.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/** Location state asking the details page to open the refund form. */
export interface OpenRefundState {
  openRefund: true;
}

/**
 * Organization Admin payment list: failed, abandoned, pending, successful and refunded payments
 * with filters. Rows open the payment's details; refunds start there.
 */
export function PaymentManagementPage() {
  const can = useAccess();
  const navigate = useNavigate();
  const mayRefund = can(REFUND_ACCESS);
  const [paymentStatus, setPaymentStatus] = useState<AdminPaymentStatus | null>(null);
  const [refundStatus, setRefundStatus] = useState<PaymentRefundStatus | null>(null);
  const [studentText, setStudentText] = useState('');
  const [cycleText, setCycleText] = useState('');
  const [range, setRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const student = useDebouncedValue(studentText).trim();
  const examCycleId = useDebouncedValue(cycleText).trim();
  const query: AdminPaymentQuery = {
    page,
    limit,
    paymentStatus,
    refundStatus,
    examCycleId,
    student,
    from: range?.from ?? null,
    to: range?.to ?? null,
  };
  const payments = useAdminPayments(query);
  const months = monthRanges();
  const filtered =
    paymentStatus !== null ||
    refundStatus !== null ||
    student !== '' ||
    examCycleId !== '' ||
    range !== null;
  const resetPage = () => {
    setPage(1);
  };

  const columns: DataTableColumn<AdminPaymentSummary>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span>{item.studentName ?? 'Name not available'}</span>
          <span className={styles.note}>{item.studentId}</span>
        </span>
      ),
    },
    {
      id: 'paymentId',
      header: 'Payment ID',
      cell: (item) => (
        <Link to={PAYMENT_MANAGEMENT_PATHS.detail(item.paymentId)} className={styles.reference}>
          {item.paymentId}
        </Link>
      ),
    },
    {
      id: 'gateway',
      header: 'Gateway transaction',
      cell: (item) => (
        <span className={styles.reference}>{item.gatewayTransactionId ?? 'None'}</span>
      ),
    },
    {
      id: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (item) => formatMoney(item.amount, item.currency),
    },
    { id: 'date', header: 'Payment date', cell: (item) => formatDateTime(item.paymentDate) },
    {
      id: 'paymentStatus',
      header: 'Payment status',
      cell: (item) => (
        <span className={styles.stack}>
          <StatusBadge value={item.paymentStatus} table={PAYMENT_STATUS_TEXT} />
          {item.failureReason && <span className={styles.note}>{item.failureReason}</span>}
          {item.retryAllowed && <span className={styles.note}>Student can retry</span>}
        </span>
      ),
    },
    {
      id: 'refundStatus',
      header: 'Refund status',
      cell: (item) => <StatusBadge value={item.refundStatus} table={PAYMENT_REFUND_STATUS_TEXT} />,
    },
    {
      id: 'examCycle',
      header: 'Exam cycle',
      defaultHidden: true,
      cell: (item) => item.examCycleId ?? 'Not available',
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Payment management"
        description="Track failed, abandoned and pending payments, and refund eligible ones."
        actions={
          can(REVENUE_REPORT_ACCESS) ? (
            <Link to={PAYMENT_MANAGEMENT_PATHS.revenue}>Revenue report</Link>
          ) : undefined
        }
      />

      <DataTable
        caption="Payments"
        hideCaption
        columns={columns}
        rows={payments.data?.payments ?? []}
        getRowId={(item) => item.paymentId}
        getRowLabel={(item) => `payment ${item.paymentId}`}
        loading={payments.isPending || (payments.isPlaceholderData && payments.isFetching)}
        error={
          payments.isError
            ? payments.error.kind === 'forbidden'
              ? 'You do not have permission to view payments.'
              : 'The payments could not be loaded.'
            : false
        }
        onRetry={() => void payments.refetch()}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Student"
              type="search"
              placeholder="Name or student ID"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={studentText}
              onChange={(event) => {
                setStudentText(event.target.value);
                resetPage();
              }}
            />
            <Select
              label="Payment status"
              options={PAYMENT_STATUS_OPTIONS}
              value={paymentStatus}
              placeholder="All"
              clearable
              onChange={(value) => {
                setPaymentStatus(value as AdminPaymentStatus | null);
                resetPage();
              }}
            />
            <Select
              label="Refund status"
              options={REFUND_STATUS_OPTIONS}
              value={refundStatus}
              placeholder="All"
              clearable
              onChange={(value) => {
                setRefundStatus(value as PaymentRefundStatus | null);
                resetPage();
              }}
            />
            <TextInput
              label="Exam cycle ID"
              type="search"
              maxLength={64}
              value={cycleText}
              onChange={(event) => {
                setCycleText(event.target.value);
                resetPage();
              }}
            />
            <DateRangeFilter
              label="Payment date"
              value={range}
              max={months.today}
              presets={[
                { id: 'this-month', label: 'This month', range: months.thisMonth },
                { id: 'last-month', label: 'Last month', range: months.lastMonth },
              ]}
              onChange={(next) => {
                setRange(next);
                resetPage();
              }}
            />
          </div>
        }
        rowActions={(item) => [
          {
            id: 'view',
            label: 'View details',
            onSelect: () => void navigate(PAYMENT_MANAGEMENT_PATHS.detail(item.paymentId)),
          },
          ...(mayRefund && item.refundAllowed
            ? [
                {
                  id: 'refund',
                  label: 'Initiate refund',
                  onSelect: () =>
                    void navigate(PAYMENT_MANAGEMENT_PATHS.detail(item.paymentId), {
                      state: { openRefund: true } satisfies OpenRefundState,
                    }),
                },
              ]
            : []),
        ]}
        emptyState={
          <EmptyState
            icon={Wallet}
            title={filtered ? 'No payments match' : 'No payments yet'}
            description={
              filtered
                ? 'Try different filters.'
                : 'Payments appear here as students pay their registration fee.'
            }
          />
        }
        pagination={
          payments.data
            ? {
                page,
                pageSize: limit,
                totalItems: payments.data.total,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: setPage,
                onPageSizeChange: (next) => {
                  setLimit(next);
                  setPage(1);
                },
              }
            : undefined
        }
      />
      <p className={styles.note}>
        Students retry failed or abandoned payments from their own payment page; it shows Retry
        Payment when the system allows it.
      </p>
    </div>
  );
}

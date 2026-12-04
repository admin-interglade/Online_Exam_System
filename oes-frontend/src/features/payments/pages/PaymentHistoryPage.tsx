import { useState } from 'react';
import { Link } from 'react-router';
import { Download, Mail, Receipt } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { usePaymentHistory } from '@/hooks/use-payment-history';
import { type PaymentHistoryItem } from '@/types/payments';

import { ResendReceiptDialog } from '../components/ResendReceiptDialog';
import { REGISTRATION_PAYMENT_PATH } from '../paths';
import { formatAmount, formatPaymentTime } from '../payment-model';
import { HISTORY_STATUS_TEXT, receiptUnavailableText } from '../receipt-model';
import { useReceiptDownload } from '../use-receipt-download';

import styles from '../Payments.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/**
 * The student's payments with status and receipts. Everything shown comes from the backend; a
 * receipt can be downloaded only when the backend marks it available (verified payments only).
 */
export function PaymentHistoryPage() {
  const can = useAccess();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const history = usePaymentHistory(page, limit);
  const receipts = useReceiptDownload();
  const [emailing, setEmailing] = useState<PaymentHistoryItem | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const columns: DataTableColumn<PaymentHistoryItem>[] = [
    {
      id: 'date',
      header: 'Date',
      hideable: false,
      cell: (item) => (item.paymentDate ? formatPaymentTime(item.paymentDate) : 'Not available'),
    },
    {
      id: 'amount',
      header: 'Amount',
      align: 'end',
      cell: (item) => formatAmount(item.amount, item.currency),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <Badge tone={HISTORY_STATUS_TEXT[item.status].tone} dot>
          {HISTORY_STATUS_TEXT[item.status].label}
        </Badge>
      ),
    },
    {
      id: 'reference',
      header: 'Transaction reference',
      cell: (item) => <span className={styles.reference}>{item.paymentId}</span>,
    },
    {
      id: 'receiptNumber',
      header: 'Receipt number',
      cell: (item) => item.receiptNumber ?? 'Not issued',
    },
    {
      id: 'receipt',
      header: 'Receipt',
      hideable: false,
      cell: (item) =>
        item.receiptAvailable ? (
          <span className={styles.rowActions}>
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Download aria-hidden="true" />}
              loading={receipts.downloadingId === item.paymentId}
              disabled={receipts.downloadingId !== null}
              aria-label={`Download receipt ${item.receiptNumber ?? item.paymentId}`}
              onClick={() => void receipts.download(item)}
            >
              Download
            </Button>
            <Button
              size="sm"
              variant="tertiary"
              leadingIcon={<Mail aria-hidden="true" />}
              aria-label={`Email receipt ${item.receiptNumber ?? item.paymentId}`}
              onClick={() => {
                setSentTo(null);
                setEmailing(item);
              }}
            >
              Email
            </Button>
          </span>
        ) : (
          <span className={styles.note}>{receiptUnavailableText(item.status)}</span>
        ),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Payment history"
        description="Your payments, their status and your receipts."
      />

      <div aria-live="polite" className={styles.messages}>
        {receipts.error && (
          <Alert status="error" title="Receipt not downloaded" onDismiss={receipts.clearError}>
            {receipts.error}
          </Alert>
        )}
        {sentTo && (
          <Alert
            status="success"
            title="Receipt email requested"
            onDismiss={() => {
              setSentTo(null);
            }}
          >
            We will email your receipt to {sentTo}. It can take a few minutes to arrive.
          </Alert>
        )}
      </div>

      <DataTable
        caption="Your payments, latest first"
        hideCaption
        columns={columns}
        rows={history.data?.payments ?? []}
        getRowId={(item) => item.paymentId}
        getRowLabel={(item) => `Payment ${item.paymentId}`}
        showColumnToggle={false}
        loading={history.isPending || (history.isPlaceholderData && history.isFetching)}
        error={
          history.isError
            ? history.error.kind === 'forbidden'
              ? 'You do not have permission to view payments.'
              : 'Your payments could not be loaded.'
            : false
        }
        onRetry={() => void history.refetch()}
        emptyState={
          <EmptyState
            icon={Receipt}
            title="No payments yet"
            description="Your payments and receipts will appear here after you pay."
            action={
              can({ allPermissions: ['payments:create'] }) ? (
                <Link to={REGISTRATION_PAYMENT_PATH}>Go to registration fee</Link>
              ) : undefined
            }
          />
        }
        pagination={
          history.data
            ? {
                page,
                pageSize: limit,
                totalItems: history.data.pagination.total,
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
        Receipts are also emailed to you automatically after a successful payment.
      </p>

      {emailing && (
        <ResendReceiptDialog
          payment={emailing}
          onClose={() => {
            setEmailing(null);
          }}
          onSent={(address) => {
            setEmailing(null);
            setSentTo(address);
          }}
        />
      )}
    </div>
  );
}

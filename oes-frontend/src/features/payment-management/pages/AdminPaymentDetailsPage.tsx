import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { ArrowLeft, RefreshCw, Undo2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useAdminPayment } from '@/hooks/use-admin-payments';
import { type AdminPaymentDetails } from '@/types/admin-payments';

import { PAYMENT_MANAGEMENT_PATHS, REFUND_ACCESS } from '../access';
import { RefundDialog } from '../components/RefundDialog';
import { StatusBadge } from '../components/StatusBadge';
import {
  formatDateTime,
  formatMoney,
  humanize,
  NOT_AVAILABLE,
  PAYMENT_REFUND_STATUS_TEXT,
  PAYMENT_STATUS_TEXT,
  REFUND_STATUS_TEXT,
} from '../payment-management-model';
import { type OpenRefundState } from './PaymentManagementPage';

import styles from '../PaymentManagement.module.css';

function wantsRefund(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as OpenRefundState).openRefund;
}

function Facts({ payment }: { payment: AdminPaymentDetails }) {
  const money = (value: number | null) => formatMoney(value, payment.currency);
  const rows = [
    {
      label: 'Student',
      value: `${payment.studentName ?? 'Name not available'} (${payment.studentId})`,
    },
    { label: 'Amount', value: money(payment.amount) },
    { label: 'Captured', value: money(payment.capturedAmount) },
    { label: 'Refunded', value: money(payment.refundedAmount) },
    { label: 'Refundable balance', value: money(payment.refundableBalance) },
    {
      label: 'Payment status',
      value: <StatusBadge value={payment.paymentStatus} table={PAYMENT_STATUS_TEXT} />,
    },
    {
      label: 'Refund status',
      value: <StatusBadge value={payment.refundStatus} table={PAYMENT_REFUND_STATUS_TEXT} />,
    },
    { label: 'Gateway transaction', value: payment.gatewayTransactionId ?? 'None' },
    { label: 'Payment date', value: formatDateTime(payment.paymentDate) },
    { label: 'Exam cycle', value: payment.examCycleId ?? NOT_AVAILABLE },
    ...(payment.failureReason ? [{ label: 'Failure reason', value: payment.failureReason }] : []),
    { label: 'Student can retry', value: payment.retryAllowed ? 'Yes' : 'No' },
  ];
  return (
    <dl className={styles.facts}>
      {rows.map((row) => (
        <div key={row.label} className={styles.fact}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One payment: amounts, statuses, attempts, status history and refunds, exactly as the backend
 * reports them. Initiate Refund appears only when the backend says the payment is eligible.
 */
export function AdminPaymentDetailsPage() {
  const paymentId = useParams().paymentId ?? '';
  const location = useLocation();
  const can = useAccess();
  const payment = useAdminPayment(paymentId);
  const [refundOpen, setRefundOpen] = useState(() => wantsRefund(location.state));

  const back = (
    <Link to={PAYMENT_MANAGEMENT_PATHS.list} className={styles.back}>
      <ArrowLeft aria-hidden="true" /> Back to payments
    </Link>
  );

  if (payment.isPending) {
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title={`Payment ${paymentId}`} />
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  }

  if (payment.isError) {
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title={`Payment ${paymentId}`} />
        <ErrorState
          title={
            payment.error.kind === 'notFound'
              ? 'Payment not found'
              : "We couldn't load this payment"
          }
          message={
            payment.error.kind === 'forbidden'
              ? 'You do not have permission to view this payment.'
              : payment.error.userMessage
          }
          onRetry={() => void payment.refetch()}
          retrying={payment.isFetching}
        />
      </div>
    );
  }

  const data = payment.data;
  const mayRefund = can(REFUND_ACCESS) && data.refundAllowed;

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={`Payment ${data.paymentId}`}
        description="Amounts and statuses as verified by the payment system."
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={payment.isFetching}
              onClick={() => void payment.refetch()}
            >
              Refresh
            </Button>
            {mayRefund && (
              <Button
                variant="danger"
                leadingIcon={<Undo2 aria-hidden="true" />}
                onClick={() => {
                  setRefundOpen(true);
                }}
              >
                Initiate refund
              </Button>
            )}
          </>
        }
      />

      <Card as="section" aria-label="Payment summary" title="Summary">
        <Facts payment={data} />
      </Card>

      <Card as="section" aria-label="Refunds" title="Refunds">
        {data.refunds.length === 0 ? (
          <p className={styles.note}>No refunds for this payment.</p>
        ) : (
          <ul className={styles.timeline}>
            {data.refunds.map((refund) => (
              <li key={refund.refundId} className={styles.timelineItem}>
                <div className={styles.rowBetween}>
                  <strong>{formatMoney(refund.amount, data.currency)}</strong>
                  <StatusBadge value={refund.status} table={REFUND_STATUS_TEXT} />
                </div>
                <span className={styles.note}>
                  {refund.refundId}
                  {refund.gatewayRefundId ? ` · Gateway ${refund.gatewayRefundId}` : ''}
                </span>
                {refund.reason && <span>Reason: {refund.reason}</span>}
                <span className={styles.note}>
                  Requested {formatDateTime(refund.requestedAt)}
                  {refund.requestedBy ? ` by ${refund.requestedBy}` : ''}
                  {refund.completedAt ? ` · Completed ${formatDateTime(refund.completedAt)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" aria-label="Payment attempts" title="Payment attempts">
        {data.attempts.length === 0 ? (
          <p className={styles.note}>No other attempts recorded.</p>
        ) : (
          <ul className={styles.timeline}>
            {data.attempts.map((attempt) => (
              <li key={attempt.id} className={styles.timelineItem}>
                <div className={styles.rowBetween}>
                  <span className={styles.reference}>{attempt.id}</span>
                  <StatusBadge value={attempt.status} table={PAYMENT_STATUS_TEXT} />
                </div>
                <span className={styles.note}>
                  {formatDateTime(attempt.at)}
                  {attempt.amount !== null
                    ? ` · ${formatMoney(attempt.amount, data.currency)}`
                    : ''}
                  {attempt.gatewayOrderId ? ` · Order ${attempt.gatewayOrderId}` : ''}
                  {attempt.gatewayTransactionId ? ` · Txn ${attempt.gatewayTransactionId}` : ''}
                </span>
                {attempt.failureReason && <span>{attempt.failureReason}</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" aria-label="Status history" title="Status history">
        {data.statusHistory.length === 0 ? (
          <p className={styles.note}>No status changes recorded.</p>
        ) : (
          <ol className={styles.timeline}>
            {data.statusHistory.map((event, index) => (
              <li key={`${event.status}-${String(index)}`} className={styles.timelineItem}>
                <strong>{humanize(event.status)}</strong>
                <span className={styles.note}>
                  {formatDateTime(event.at)}
                  {event.source ? ` · ${humanize(event.source)}` : ''}
                </span>
                {event.note && <span>{event.note}</span>}
              </li>
            ))}
          </ol>
        )}
      </Card>

      {refundOpen && mayRefund && (
        <RefundDialog
          payment={data}
          onClose={() => {
            setRefundOpen(false);
          }}
        />
      )}
    </div>
  );
}

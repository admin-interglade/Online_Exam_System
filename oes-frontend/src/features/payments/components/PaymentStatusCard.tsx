import { type ReactNode } from 'react';
import { CreditCard, RefreshCw, RotateCcw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type CouponQuote, type PaymentOrder, type RegistrationFee } from '@/types/payments';

import {
  type CheckoutNotice,
  checkoutNoticeText,
  formatAmount,
  type PaymentView,
  VIEW_TEXT,
} from '../payment-model';
import { type CheckoutPhase } from '../use-checkout';
import { FeeBreakdown } from './FeeBreakdown';

import styles from '../Payments.module.css';

export interface PaymentStatusCardProps {
  fee: RegistrationFee;
  view: PaymentView;
  coupon: CouponQuote | null;
  /** False when the user lacks `payments:create`; the backend enforces it anyway. */
  mayPay: boolean;
  phase: CheckoutPhase;
  /** The order being paid, while checkout is open (its amount is the backend's). */
  order: PaymentOrder | null;
  notice: CheckoutNotice | null;
  /** True when the latest payment status could not be loaded. */
  statusUnavailable: boolean;
  /** For a failed payment: the backend's reason, whether it was abandoned, and if retry is allowed. */
  failure: { message: string | null; abandoned: boolean; retryAllowed: boolean } | null;
  checking: boolean;
  /** The coupon form, shown while a payment can still start. */
  couponForm: ReactNode;
  onPay: () => void;
  onCheckStatus: () => void;
}

function phaseLabel(phase: CheckoutPhase, order: PaymentOrder | null): string {
  switch (phase) {
    case 'creating':
      return 'Preparing payment…';
    case 'checkout':
      return order
        ? `Complete the payment of ${formatAmount(order.amount, order.currency)} in the payment window…`
        : 'Complete the payment in the payment window…';
    case 'verifying':
      return 'Verifying payment…';
    case 'idle':
      return '';
  }
}

/** The fee, the backend's status, and the one action that applies. */
export function PaymentStatusCard(props: PaymentStatusCardProps) {
  const { fee, view, coupon, mayPay, phase, order, notice, statusUnavailable, checking } = props;
  const text = VIEW_TEXT[view];
  const busy = phase !== 'idle';
  const failure = props.failure;
  const retryBlocked = view === 'failed' && failure?.retryAllowed === false;
  const action = mayPay && (view === 'due' || (view === 'failed' && !retryBlocked)) ? view : null;
  const showCheck = view === 'confirming' || notice?.kind === 'unconfirmed';
  const noticeText = notice ? checkoutNoticeText(notice) : null;
  const total = coupon && action ? coupon.totalAmount : fee.totalAmount;

  return (
    <Card as="section" aria-label="Registration fee" title="Registration fee">
      <div className={styles.summary}>
        <p className={styles.amount}>
          <span className="srOnly">Total payable: </span>
          {formatAmount(total, fee.currency)}
        </p>
        <Badge tone={text.tone} dot>
          <span className="srOnly">Payment status: </span>
          {text.label}
        </Badge>
      </div>
      <p className={styles.note}>{text.description}</p>

      <FeeBreakdown fee={fee} coupon={action ? coupon : null} />

      {action && props.couponForm}

      <div className={styles.messages} aria-live="polite">
        {view === 'failed' && !notice && !busy && (
          <Alert
            status="error"
            title={failure?.abandoned ? 'Payment not completed' : 'Payment failed'}
          >
            {failure?.message ??
              (failure?.abandoned
                ? 'The payment was not completed in time, so nothing was charged.'
                : 'The payment did not go through.')}{' '}
            {mayPay && !retryBlocked
              ? 'Use Retry Payment to try again.'
              : 'Retry is not available for this payment. Please contact support.'}
          </Alert>
        )}
        {view === 'confirming' && (
          <Alert status="info" title="Payment confirmation in progress">
            We will update this page automatically when your payment is confirmed. You can also
            check the status now.
          </Alert>
        )}
        {statusUnavailable && view === 'confirming' && (
          <Alert status="warning" title="Status check unavailable">
            We could not check the latest payment status. Your payment is not marked as failed; try
            checking again in a moment.
          </Alert>
        )}
        {noticeText && (
          <Alert status={noticeText.status} title={noticeText.title}>
            {noticeText.body}
          </Alert>
        )}
        {busy && (
          <p className={styles.note} role="status">
            {phaseLabel(phase, order)}
          </p>
        )}
      </div>

      {(action || showCheck) && (
        <div className={styles.actions}>
          {action && (
            <Button
              size="lg"
              loading={busy}
              disabled={busy}
              leadingIcon={
                action === 'failed' ? (
                  <RotateCcw aria-hidden="true" />
                ) : (
                  <CreditCard aria-hidden="true" />
                )
              }
              onClick={props.onPay}
            >
              {action === 'failed' ? 'Retry Payment' : 'Pay Now'}
            </Button>
          )}
          {showCheck && (
            <Button
              variant="secondary"
              loading={checking}
              disabled={busy || checking}
              leadingIcon={<RefreshCw aria-hidden="true" />}
              onClick={props.onCheckStatus}
            >
              Check payment status
            </Button>
          )}
        </div>
      )}
      {action && (
        <p className={styles.note}>
          You can pay by UPI, debit or credit card, net banking or wallet in the secure payment
          window. Your card details are entered there, never on this site.
        </p>
      )}
    </Card>
  );
}

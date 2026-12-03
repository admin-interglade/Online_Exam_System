import { CreditCard, RefreshCw, RotateCcw } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type RegistrationPayment } from '@/types/payments';

import {
  checkoutNoticeText,
  formatPaymentMoney,
  payAction,
  PAYMENT_STATUS_TEXT,
} from '../payment-model';
import { type CheckoutNotice, type CheckoutPhase } from '../use-checkout';

import styles from '../Payments.module.css';

export interface PaymentStatusCardProps {
  payment: RegistrationPayment;
  /** False when the user lacks `payments:create`; the backend enforces it anyway. */
  mayPay: boolean;
  phase: CheckoutPhase;
  notice: CheckoutNotice | null;
  checking: boolean;
  onPay: () => void;
  onCheckStatus: () => void;
}

const PHASE_LABELS: Readonly<Record<Exclude<CheckoutPhase, 'idle'>, string>> = {
  creating: 'Preparing payment…',
  checkout: 'Complete the payment in the payment window…',
  verifying: 'Confirming payment…',
  redirecting: 'Taking you to the payment page…',
};

/** The registration fee, the backend's status, and the one action that applies. */
export function PaymentStatusCard(props: PaymentStatusCardProps) {
  const { payment, mayPay, phase, notice, checking, onPay, onCheckStatus } = props;
  const text = PAYMENT_STATUS_TEXT[payment.status];
  const action = mayPay ? payAction(payment) : null;
  const busy = phase !== 'idle';
  const showCheck = payment.status === 'PENDING' || notice?.kind === 'verify-failed';

  return (
    <Card as="section" aria-label="Registration fee" title="Registration fee">
      <div className={styles.summary}>
        <p className={styles.amount}>
          {payment.fee ? formatPaymentMoney(payment.fee) : '—'}
          <span className="srOnly">{payment.fee ? '' : 'No fee applies'}</span>
        </p>
        <Badge tone={text.tone} dot>
          {text.label}
        </Badge>
      </div>
      <p className={styles.note}>
        {payment.status === 'SPONSORED' && payment.sponsorName
          ? `Your registration fee is paid by ${payment.sponsorName}. You do not need to pay.`
          : text.description}
      </p>

      {notice && (
        <Alert status={checkoutNoticeText(notice).status} title={checkoutNoticeText(notice).title}>
          {checkoutNoticeText(notice).body}
        </Alert>
      )}

      <div className={styles.actions} aria-live="polite">
        {action && (
          <Button
            size="lg"
            loading={busy}
            disabled={busy}
            leadingIcon={
              action === 'retry' ? (
                <RotateCcw aria-hidden="true" />
              ) : (
                <CreditCard aria-hidden="true" />
              )
            }
            onClick={onPay}
          >
            {busy ? PHASE_LABELS[phase] : action === 'retry' ? 'Try payment again' : 'Pay Now'}
          </Button>
        )}
        {!action && busy && <p className={styles.note}>{PHASE_LABELS[phase]}</p>}
        {showCheck && (
          <Button
            variant="secondary"
            loading={checking}
            disabled={busy || checking}
            leadingIcon={<RefreshCw aria-hidden="true" />}
            onClick={onCheckStatus}
          >
            Check payment status
          </Button>
        )}
      </div>
      {action && (
        <p className={styles.note}>
          You can pay by UPI, debit or credit card, net banking or wallet in the secure payment
          window. Your card details are entered there, never on this site.
        </p>
      )}
    </Card>
  );
}

import { type ReactNode } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CreditCard,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { SupportCard } from '@/components/common/SupportCard';
import { type CouponQuote, type PaymentOrder, type RegistrationFee } from '@/types/payments';

import { type CompetitionSummary } from '../competition-summary';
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
  /** Confirms replacing an open order priced with another coupon (see the open-order notice). */
  onReplaceOpenOrder?: () => void;
  /** The competition being paid for; null when the dashboard has none to show. */
  competition: CompetitionSummary | null;
}

/** Ways to pay inside the gateway's secure window (card details are never entered here). */
const METHODS = [
  { id: 'upi', label: 'UPI', icon: Smartphone },
  { id: 'card', label: 'Cards', icon: CreditCard },
  { id: 'netbanking', label: 'Net banking', icon: Building2 },
  { id: 'wallet', label: 'Wallets', icon: Wallet },
] as const;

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

/**
 * Checkout (Figma "Complete Your Registration"): the payment method and the one action that
 * applies on the left, the backend's fee summary and status on the right.
 */
export function PaymentStatusCard(props: PaymentStatusCardProps) {
  const { fee, view, coupon, mayPay, phase, order, notice, statusUnavailable, checking } = props;
  const text = VIEW_TEXT[view];
  const busy = phase !== 'idle';
  const failure = props.failure;
  const retryBlocked = view === 'failed' && failure?.retryAllowed === false;
  const action = mayPay && (view === 'due' || (view === 'failed' && !retryBlocked)) ? view : null;
  const showCheck =
    view === 'confirming' || notice?.kind === 'unconfirmed' || notice?.kind === 'open-order';
  const noticeText = notice ? checkoutNoticeText(notice) : null;
  const total = coupon && action ? coupon.totalAmount : fee.totalAmount;

  return (
    <section aria-label="Registration fee" className={styles.checkout}>
      <div className={styles.methodCard}>
        <h2 className={styles.cardHeading}>Payment Method</h2>
        <div className={styles.methodOption}>
          <div className={styles.methodTop}>
            <span className={styles.methodRadio} aria-hidden="true" />
            <span className={styles.methodName}>Secure online checkout</span>
            <ShieldCheck aria-hidden="true" className={styles.methodShield} />
          </div>
          <ul className={styles.methodList} aria-label="Accepted payment methods">
            {METHODS.map(({ id, label, icon: Icon }) => (
              <li key={id}>
                <Icon aria-hidden="true" />
                {label}
              </li>
            ))}
          </ul>
          <p className={styles.note}>
            You choose how to pay in the secure payment window. Your card and bank details are
            entered there, never on this site.
          </p>
        </div>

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
              We could not check the latest payment status. Your payment is not marked as failed;
              try checking again in a moment.
            </Alert>
          )}
          {noticeText && (
            <Alert
              status={noticeText.status}
              title={noticeText.title}
              action={
                notice?.kind === 'open-order' && props.onReplaceOpenOrder ? (
                  <Button variant="link" disabled={busy} onClick={props.onReplaceOpenOrder}>
                    Start a new payment
                  </Button>
                ) : undefined
              }
            >
              {noticeText.body}
            </Alert>
          )}
          {busy && (
            <p className={styles.note} role="status">
              {phaseLabel(phase, order)}
            </p>
          )}
        </div>

        <div className={styles.actions}>
          <Link to={ROUTES.DASHBOARD} className={styles.backLink}>
            <ArrowLeft aria-hidden="true" /> Back to Dashboard
          </Link>
          {showCheck && (
            <Button
              variant="secondary"
              size="lg"
              className={styles.pill}
              loading={checking}
              disabled={busy || checking}
              leadingIcon={<RefreshCw aria-hidden="true" />}
              onClick={props.onCheckStatus}
            >
              Check payment status
            </Button>
          )}
          {action && (
            <Button
              size="lg"
              className={styles.payButton}
              loading={busy}
              disabled={busy}
              leadingIcon={action === 'failed' ? <RotateCcw aria-hidden="true" /> : undefined}
              trailingIcon={action === 'due' ? <ArrowRight aria-hidden="true" /> : undefined}
              onClick={props.onPay}
            >
              {action === 'failed'
                ? 'Retry Payment'
                : `Pay Securely ${formatAmount(total, fee.currency)}`}
            </Button>
          )}
        </div>
      </div>

      <div className={styles.summaryColumn}>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTop}>
            <h2 className={styles.summaryHeading}>Payment Summary</h2>
            <Badge tone={text.tone} dot className={styles.summaryBadge}>
              <span className="srOnly">Payment status: </span>
              {text.label}
            </Badge>
          </div>
          {props.competition && (
            <div>
              <p className={styles.summaryEyebrow}>Competition</p>
              <p className={styles.summaryEvent}>{props.competition.title}</p>
            </div>
          )}
          <FeeBreakdown fee={fee} coupon={action ? coupon : null} />
          <p className={styles.summaryNote}>{text.description}</p>
          <ul className={styles.trust}>
            <li>
              <Lock aria-hidden="true" /> SSL encrypted payment
            </li>
            <li>
              <ShieldCheck aria-hidden="true" /> 100% secure checkout
            </li>
          </ul>
        </div>
        <SupportCard
          title="Transaction issues?"
          description="Contact payment support immediately"
        />
      </div>
    </section>
  );
}

import { Link } from 'react-router';
import { ArrowRight, Check, Download, Lock, Mail, ShieldCheck } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { SupportCard } from '@/components/common/SupportCard';
import {
  type PaymentStatusDetails,
  type PaymentVerification,
  type RegistrationFee,
} from '@/types/payments';

import { type CompetitionSummary } from '../competition-summary';
import { PAYMENT_HISTORY_PATH } from '../paths';
import { formatAccountStatus, formatAmount, formatPaymentTime } from '../payment-model';
import { useReceiptDownload } from '../use-receipt-download';

import styles from '../Payments.module.css';

export interface PaymentConfirmationProps {
  fee: RegistrationFee;
  /** The payment's latest status from the backend, when its id is known. */
  details: PaymentStatusDetails | undefined;
  /** The verify response from this visit, if the payment was just made. */
  verification: PaymentVerification | null;
  /** Opens the registration confirmation. */
  onContinue: () => void;
  competition: CompetitionSummary | null;
}

/**
 * "Payment Successful!" (Figma). Shown only after the backend reports SUCCESS. Account status
 * and exam access appear only as the backend states them; nothing is assumed from the payment.
 */
export function PaymentConfirmation({
  fee,
  details,
  verification,
  onContinue,
  competition,
}: PaymentConfirmationProps) {
  const accountStatus = details?.accountStatus ?? verification?.accountStatus ?? null;
  const examAccess = details?.examAccess ?? verification?.examAccess ?? null;
  const receipts = useReceiptDownload();
  const rows = [
    // Only the backend's recorded amount: the fee shown before payment may differ (coupon).
    ...(details && details.amount !== null
      ? [
          {
            label: 'Amount paid',
            value: (
              <>
                <span className={styles.paidAmount}>
                  {formatAmount(details.amount, details.currency ?? fee.currency)}
                </span>{' '}
                <span className={styles.paidCurrency}>{details.currency ?? fee.currency}</span>
              </>
            ),
          },
        ]
      : []),
    {
      label: 'Status',
      value: <span className={styles.confirmed}>Confirmed</span>,
    },
    ...(details ? [{ label: 'Payment reference', value: details.paymentId }] : []),
    ...(details?.gatewayPaymentId
      ? [{ label: 'Transaction ID', value: details.gatewayPaymentId }]
      : []),
    ...(details?.paidAt
      ? [{ label: 'Payment date', value: formatPaymentTime(details.paidAt) }]
      : []),
    ...(accountStatus
      ? [{ label: 'Account status', value: formatAccountStatus(accountStatus) }]
      : []),
    ...(examAccess === null
      ? []
      : [{ label: 'Exam access', value: examAccess ? 'Unlocked' : 'Not yet available' }]),
  ];

  return (
    <section aria-label="Payment confirmation" className={styles.result}>
      <div className={styles.resultBadge} role="status">
        <span className={styles.resultIcon}>
          <Check aria-hidden="true" />
        </span>
        <span className={styles.resultDot} aria-hidden="true" />
      </div>
      <h1 className={styles.resultTitle}>Payment Successful!</h1>
      <p className={styles.resultSubtitle}>
        {accountStatus === 'ACTIVE'
          ? 'Your payment has been confirmed and your account is active.'
          : 'Your payment has been confirmed.'}
      </p>

      <div className={styles.resultCard}>
        <div className={styles.resultHeader}>
          <p className={styles.resultEyebrow}>Paid for</p>
          <p className={styles.resultName}>
            Registration fee{competition ? ` · ${competition.title}` : ''}
          </p>
        </div>
        <div className={styles.resultBody}>
          <dl className={styles.resultGrid}>
            {rows.map((row) => (
              <div key={row.label} className={styles.resultItem}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className={styles.resultNote}>
            <span className={styles.resultNoteIcon} aria-hidden="true">
              <Mail />
            </span>
            Your receipt is also emailed to you automatically.
          </p>
          {receipts.error && (
            <Alert status="warning" title="Receipt not downloaded" onDismiss={receipts.clearError}>
              {receipts.error}
            </Alert>
          )}
          <Button
            size="lg"
            fullWidth
            className={styles.payButton}
            trailingIcon={<ArrowRight aria-hidden="true" />}
            onClick={onContinue}
          >
            Continue to Registration Confirmation
          </Button>
          <div className={styles.resultLinks}>
            {details && (
              <Button
                variant="tertiary"
                leadingIcon={<Download aria-hidden="true" />}
                loading={receipts.downloadingId !== null}
                disabled={receipts.downloadingId !== null}
                onClick={() =>
                  void receipts.download({ paymentId: details.paymentId, receiptNumber: null })
                }
              >
                Download receipt
              </Button>
            )}
            <Link to={PAYMENT_HISTORY_PATH}>Payment history</Link>
          </div>
        </div>
      </div>

      <SupportCard
        className={styles.resultSupport}
        title="Need help with your registration?"
        description="Contact support for assistance with your transaction"
      />
      <TrustRow labels={['SSL secured', 'Verified']} />
    </section>
  );
}

/** Small "SSL secured · Verified" line under the result cards. */
export function TrustRow({ labels }: { labels: [string, string] }) {
  return (
    <ul className={styles.trustRow}>
      <li>
        <Lock aria-hidden="true" /> {labels[0]}
      </li>
      <li>
        <ShieldCheck aria-hidden="true" /> {labels[1]}
      </li>
    </ul>
  );
}

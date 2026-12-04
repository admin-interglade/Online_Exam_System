import { Link } from 'react-router';
import { ArrowRight, CheckCircle2, Download } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Card } from '@/components/common/Card';
import {
  type PaymentStatusDetails,
  type PaymentVerification,
  type RegistrationFee,
} from '@/types/payments';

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
}

/**
 * Shown only after the backend reports SUCCESS. Account status and exam access appear only as
 * the backend states them; nothing is assumed from the payment alone.
 */
export function PaymentConfirmation({ fee, details, verification }: PaymentConfirmationProps) {
  const accountStatus = details?.accountStatus ?? verification?.accountStatus ?? null;
  const examAccess = details?.examAccess ?? verification?.examAccess ?? null;
  const receipts = useReceiptDownload();
  const rows = [
    ...(details ? [{ label: 'Payment reference', value: details.paymentId }] : []),
    ...(details?.gatewayPaymentId
      ? [{ label: 'Transaction ID', value: details.gatewayPaymentId }]
      : []),
    // Only the backend's recorded amount: the fee shown before payment may differ (coupon).
    ...(details && details.amount !== null
      ? [
          {
            label: 'Amount paid',
            value: formatAmount(details.amount, details.currency ?? fee.currency),
          },
        ]
      : []),
    ...(details?.paidAt ? [{ label: 'Paid on', value: formatPaymentTime(details.paidAt) }] : []),
    ...(accountStatus
      ? [{ label: 'Account status', value: formatAccountStatus(accountStatus) }]
      : []),
    ...(examAccess === null
      ? []
      : [{ label: 'Exam access', value: examAccess ? 'Unlocked' : 'Not yet available' }]),
  ];

  return (
    <Card as="section" aria-label="Payment confirmation">
      <div className={styles.success} role="status">
        <CheckCircle2 aria-hidden="true" className={styles.successIcon} />
        <div>
          <h2 className={styles.successTitle}>Payment successful</h2>
          <p className={styles.note}>
            {accountStatus === 'ACTIVE'
              ? 'Your registration fee is confirmed and your account is active.'
              : 'Your registration fee is confirmed.'}
          </p>
        </div>
      </div>
      <dl className={styles.details}>
        {rows.map((row) => (
          <div key={row.label} className={styles.detail}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {receipts.error && (
        <Alert status="warning" title="Receipt not downloaded" onDismiss={receipts.clearError}>
          {receipts.error}
        </Alert>
      )}
      <div className={styles.confirmationActions}>
        <CtaLink to={ROUTES.DASHBOARD} trailingIcon={<ArrowRight />}>
          Go to dashboard
        </CtaLink>
        {details && (
          <Button
            variant="secondary"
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
      <p className={styles.note}>Your receipt is also emailed to you automatically.</p>
    </Card>
  );
}

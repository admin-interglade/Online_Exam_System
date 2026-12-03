import { Link } from 'react-router';
import { ExternalLink, FileText } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { type PaymentTransaction } from '@/types/payments';

import {
  formatPaymentMoney,
  formatPaymentTime,
  receiptLink,
  TRANSACTION_STATUS_LABELS,
} from '../payment-model';

import styles from '../Payments.module.css';

/**
 * The latest transaction exactly as the backend returns it. The receipt action appears only when
 * the backend provides a receipt; nothing is generated from the checkout result.
 */
export function TransactionDetails({ transaction }: { transaction: PaymentTransaction }) {
  const receipt = receiptLink(transaction.receiptUrl);
  const rows = [
    { label: 'Payment reference', value: transaction.reference },
    { label: 'Amount', value: formatPaymentMoney(transaction.amount) },
    { label: 'Status', value: TRANSACTION_STATUS_LABELS[transaction.status] },
    ...(transaction.paidAt
      ? [{ label: 'Paid on', value: formatPaymentTime(transaction.paidAt) }]
      : []),
    ...(transaction.gatewayReference
      ? [{ label: 'Gateway reference', value: transaction.gatewayReference }]
      : []),
  ];

  return (
    <Card as="section" aria-label="Transaction details" title="Transaction details">
      <dl className={styles.details}>
        {rows.map((row) => (
          <div key={row.label} className={styles.detail}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {receipt ? (
        receipt.external ? (
          <a
            href={receipt.href}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.receipt}
          >
            <FileText aria-hidden="true" /> View receipt
            <ExternalLink aria-hidden="true" />
            <span className="srOnly"> (opens in a new tab)</span>
          </a>
        ) : (
          <Link to={receipt.href} className={styles.receipt}>
            <FileText aria-hidden="true" /> View receipt
          </Link>
        )
      ) : (
        transaction.status === 'SUCCEEDED' && (
          <p className={styles.note}>A receipt is not available for this payment yet.</p>
        )
      )}
    </Card>
  );
}

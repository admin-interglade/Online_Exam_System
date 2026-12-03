import { CreditCard } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useRefreshPaymentStatus, useRegistrationPayment } from '@/hooks/use-registration-payment';
import { paymentService } from '@/services/payments/payment-service';

import { PaymentStatusCard } from '../components/PaymentStatusCard';
import { TransactionDetails } from '../components/TransactionDetails';
import { useCheckout } from '../use-checkout';

import styles from '../Payments.module.css';

/**
 * Registration-fee payment. Every status shown comes from the backend; the gateway's result is
 * only forwarded for server-side verification, and the page re-reads the status afterwards.
 */
export function RegistrationPaymentPage() {
  const can = useAccess();
  const payment = useRegistrationPayment();
  const refresh = useRefreshPaymentStatus();
  const checkout = useCheckout();

  const header = (
    <PageHeader
      title="Registration fee"
      description="Pay your registration fee and see your payment status."
    />
  );

  if (!paymentService.isConfigured()) {
    return (
      <>
        {header}
        <Card>
          <EmptyState
            icon={CreditCard}
            title="Online payment is not available yet"
            description="Online payment opens here soon. Your payment status will also appear on your dashboard."
          />
        </Card>
      </>
    );
  }

  if (payment.isPending) {
    return (
      <>
        {header}
        <div className={styles.layout} aria-busy="true" aria-label="Loading your payment status">
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      </>
    );
  }

  if (payment.isError) {
    return (
      <>
        {header}
        <ErrorState
          title="We couldn't load your payment status"
          message={payment.error.userMessage}
          onRetry={() => void payment.refetch()}
          retrying={payment.isFetching}
        />
      </>
    );
  }

  return (
    <>
      {header}
      <div className={styles.layout}>
        <PaymentStatusCard
          payment={payment.data}
          mayPay={can({ allPermissions: ['payments:create'] })}
          phase={checkout.phase}
          notice={checkout.notice}
          checking={payment.isFetching}
          onPay={() => void checkout.start()}
          onCheckStatus={() => {
            checkout.clearNotice();
            void refresh();
          }}
        />
        {payment.data.latestTransaction && (
          <TransactionDetails transaction={payment.data.latestTransaction} />
        )}
      </div>
    </>
  );
}

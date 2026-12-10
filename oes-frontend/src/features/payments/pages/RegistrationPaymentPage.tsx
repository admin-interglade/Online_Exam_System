import { useEffect, useRef, useState } from 'react';

import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import {
  usePaymentStatus,
  useRefreshPaymentStatus,
  useRefreshSessionAfterPayment,
  useRegistrationFee,
} from '@/hooks/use-registration-payment';
import { useStudentDashboard } from '@/hooks/use-student-dashboard';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';

import { toCompetitionSummary } from '../competition-summary';
import { CouponForm } from '../components/CouponForm';
import { PaymentConfirmation } from '../components/PaymentConfirmation';
import { PaymentStatusCard } from '../components/PaymentStatusCard';
import { RegistrationConfirmed } from '../components/RegistrationConfirmed';
import { paymentView } from '../payment-model';
import { useCheckout, usePaymentAttempt } from '../use-checkout';
import { useCoupon } from '../use-coupon';

import styles from '../Payments.module.css';

/**
 * Registration-fee payment. Every amount and status shown comes from the backend. Loading or
 * refreshing the page only reads the status (never creates an order); a payment handed to the
 * backend is shown as "confirming" until the backend reports SUCCESS or FAILED.
 */
export function RegistrationPaymentPage() {
  const can = useAccess();
  const user = useAppSelector(selectCurrentUser);
  const userId = user?.id ?? '';
  const [showRegistered, setShowRegistered] = useState(false);
  // The competition the fee is for (the exam the student enrolled in from the dashboard).
  const competition = toCompetitionSummary(useStudentDashboard().data?.upcomingExam);
  const fee = useRegistrationFee();
  const { attempt, setAttempt } = usePaymentAttempt(userId);
  const checkout = useCheckout(userId, setAttempt);
  const coupon = useCoupon(fee.data?.examCycleId ?? null);
  const refresh = useRefreshPaymentStatus();
  const refreshSession = useRefreshSessionAfterPayment();

  const paymentId = attempt?.paymentId ?? fee.data?.paymentId ?? null;
  const status = usePaymentStatus(paymentId, attempt?.submitted === true);

  const view = fee.data
    ? paymentView({
        fee: fee.data,
        attempt,
        status: status.data,
        verification: checkout.verification,
      })
    : null;

  // Once the backend confirms a payment this page submitted: stop treating it as unresolved,
  // and pick up what activation changed (dashboard, session permissions such as exam access).
  const settled = useRef(false);
  useEffect(() => {
    if (view !== 'paid' || !attempt?.submitted || settled.current) return;
    settled.current = true;
    setAttempt({ ...attempt, submitted: false });
    void refresh();
    void refreshSession();
  }, [view, attempt, setAttempt, refresh, refreshSession]);

  const pay = (replaceOpenOrder: boolean) =>
    fee.data &&
    checkout.start({
      couponCode: coupon.applied?.couponCode ?? null,
      fresh: view === 'failed',
      examCycleId: fee.data.examCycleId,
      // Links the new order to the failed one so its history is kept.
      retryPaymentId: view === 'failed' ? paymentId : null,
      openOrder: fee.data.openOrder,
      replaceOpenOrder,
    });

  const header = (
    <header className={styles.pageHeader}>
      <h1 className={styles.pageTitle}>Complete Your Registration</h1>
      <p className={styles.pageSubtitle}>
        Review your payment details, apply a coupon and continue securely.
      </p>
    </header>
  );

  if (fee.isPending) {
    return (
      <>
        {header}
        <div className={styles.layout} aria-busy="true" aria-label="Loading your registration fee">
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      </>
    );
  }

  if (fee.isError || !view) {
    return (
      <>
        {header}
        <ErrorState
          title="We couldn't load your registration fee"
          message={fee.error?.userMessage ?? 'Please try again.'}
          onRetry={() => void fee.refetch()}
          retrying={fee.isFetching}
        />
      </>
    );
  }

  const mayPay = can({ allPermissions: ['payments:create'] });
  const paidDetails = status.data?.paymentStatus === 'SUCCESS' ? status.data : undefined;

  if (view === 'paid') {
    return showRegistered ? (
      <RegistrationConfirmed
        studentName={user?.displayName ?? null}
        details={paidDetails}
        verification={checkout.verification}
        competition={competition}
      />
    ) : (
      <PaymentConfirmation
        fee={fee.data}
        details={paidDetails}
        verification={checkout.verification}
        onContinue={() => setShowRegistered(true)}
        competition={competition}
      />
    );
  }

  return (
    <>
      {header}
      <div className={styles.layout}>
        <PaymentStatusCard
          competition={competition}
          fee={fee.data}
          view={view}
          coupon={coupon.applied}
          mayPay={mayPay}
          phase={checkout.phase}
          order={checkout.order}
          notice={checkout.notice}
          statusUnavailable={status.isError}
          failure={
            view === 'failed'
              ? {
                  message: status.data?.message ?? null,
                  abandoned:
                    status.data?.paymentStatus === 'ABANDONED' ||
                    (!status.data && fee.data.paymentStatus === 'ABANDONED'),
                  retryAllowed: status.data?.retryAllowed ?? true,
                }
              : null
          }
          checking={fee.isFetching || status.isFetching}
          couponForm={
            <CouponForm
              applied={coupon.applied}
              justApplied={coupon.justApplied}
              currency={fee.data.currency}
              validating={coupon.validating}
              error={coupon.error}
              disabled={checkout.busy}
              onApply={coupon.apply}
              onRemove={coupon.remove}
            />
          }
          onPay={() => void pay(false)}
          onReplaceOpenOrder={() => void pay(true)}
          onCheckStatus={() => {
            checkout.clearNotice();
            void refresh();
          }}
        />
      </div>
    </>
  );
}

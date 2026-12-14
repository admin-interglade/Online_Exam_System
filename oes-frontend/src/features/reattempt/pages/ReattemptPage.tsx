import { useEffect } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useReattemptCycles,
  useReattemptEligibility,
  useReattemptRegistration,
} from '@/hooks/use-reattempt';

import { EligibleView } from '../components/EligibleView';
import { NotEligibleView } from '../components/NotEligibleView';
import { RegistrationPanel } from '../components/RegistrationPanel';
import { UpcomingReminders } from '../components/UpcomingReminders';
import { REATTEMPT_CONTENT } from '../content/reattempt-content';
import {
  type RegistrationSummary,
  summaryFromRegistration,
  summaryFromStatus,
} from '../reattempt-model';
import { useReattemptFlow } from '../use-reattempt-flow';

import styles from '../Reattempt.module.css';

/**
 * "Ready for another attempt?": shows only what the server says (eligibility, dates, fee,
 * attempt number). Registering is one click; a paid one continues into the payment checkout,
 * and the page then waits for the server to report REGISTERED.
 */
export function ReattemptPage() {
  const eligibility = useReattemptEligibility();
  const flow = useReattemptFlow();
  const data = eligibility.data;
  const registrationId =
    flow.registered?.registrationId ?? data?.activeRegistration?.registrationId ?? null;
  const registration = useReattemptRegistration(registrationId, flow.awaiting);
  const cycles = useReattemptCycles(data?.eligible === true);

  const status = registration.data?.status;
  const { awaiting, settle } = flow;
  useEffect(() => {
    // The server's status is final once it is no longer waiting for the payment.
    if (awaiting && status !== undefined && status !== 'PENDING_PAYMENT') settle();
  }, [awaiting, status, settle]);

  const header = (
    <PageHeader title={REATTEMPT_CONTENT.pageTitle} description={REATTEMPT_CONTENT.intro} />
  );

  if (eligibility.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label={REATTEMPT_CONTENT.loading}>
        {header}
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (eligibility.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title={REATTEMPT_CONTENT.loadError.title}
          message={REATTEMPT_CONTENT.loadError.message}
          onRetry={() => void eligibility.refetch()}
          retrying={eligibility.isFetching}
        />
      </div>
    );
  }

  let summary: RegistrationSummary | null = null;
  if (registration.data) summary = summaryFromStatus(registration.data);
  else if (flow.registered) summary = summaryFromRegistration(flow.registered);
  if (summary?.status === 'CANCELLED') summary = null;

  const waitingForRegistration = registrationId !== null && registration.isPending && !summary;
  const noticeText = flow.notice ? REATTEMPT_CONTENT.notices[flow.notice] : null;

  return (
    <div className={styles.page}>
      {header}
      {noticeText && (
        <Alert
          status={flow.notice === 'cancelled' ? 'info' : 'warning'}
          onDismiss={flow.dismissNotice}
        >
          {noticeText}
        </Alert>
      )}
      {waitingForRegistration ? (
        <div aria-busy="true" aria-label={REATTEMPT_CONTENT.registration.loading}>
          <Skeleton height="var(--size-dashboard-card-min)" />
        </div>
      ) : summary ? (
        <RegistrationPanel
          summary={summary}
          confirming={flow.awaiting}
          busy={flow.busy}
          onPay={(examId) => void flow.pay(examId)}
        />
      ) : data?.eligible ? (
        <EligibleView
          eligibility={data}
          cycles={cycles.data ?? []}
          cyclesFailed={cycles.isError}
          busy={flow.busy}
          onRegister={(examId) => void flow.register(examId)}
        />
      ) : (
        data && <NotEligibleView eligibility={data} />
      )}
      <UpcomingReminders enabled={data?.eligible === true && !summary} />
      {registrationId !== null && registration.isError && !summary && (
        <Alert status="warning">{REATTEMPT_CONTENT.registration.loadError}</Alert>
      )}
    </div>
  );
}

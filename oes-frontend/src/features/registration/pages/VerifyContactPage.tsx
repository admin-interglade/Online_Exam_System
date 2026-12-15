import { useCallback } from 'react';
import { Link, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useVerificationStatus } from '@/hooks/use-contact-verification-queries';
import { CONTACT_VERIFICATION_QUERY_KEYS } from '@/services/registration/contact-verification-service';
import { type VerificationStatus } from '@/types/contact-verification';

import { type VerifyPageState } from '../paths';
import { ContactChannelPanel } from '../verification/ContactChannelPanel';
import { Msg91MobilePanel } from '../verification/Msg91MobilePanel';
import { CONTACT_LABELS, VERIFICATION_MESSAGES } from '../verification/verification-model';

import styles from '../Registration.module.css';

function NextStep({ status }: { status: VerificationStatus }) {
  if (status.complete) {
    return (
      <Alert status="success" title="Contact details verified">
        The next step is paying the registration fee. Payment is not available in the portal yet;
        your account stays in <strong>Pending Payment</strong> until it is paid.
      </Alert>
    );
  }
  const missing = status.channels
    .filter((channel) => channel.status !== 'VERIFIED')
    .map((channel) => CONTACT_LABELS[channel.type].toLowerCase());
  return (
    <Alert status="info" title="Next step">
      Verify your {missing.join(' and ')} to continue. You can pay the registration fee once every
      contact detail is verified.
    </Alert>
  );
}

/**
 * Contact verification (OES-34). Everything shown comes from the backend's status; the page
 * never decides on its own that a student is verified or may continue.
 */
export function VerifyContactPage() {
  const state = useLocation().state as VerifyPageState | null;
  const registration = state?.registration;
  const statusQuery = useVerificationStatus();
  const queryClient = useQueryClient();
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: CONTACT_VERIFICATION_QUERY_KEYS.status() });
  }, [queryClient]);

  const header = (
    <header className={styles.header}>
      <h1 className={styles.title}>Verify your contact details</h1>
      <p className={styles.muted}>
        We need to confirm your email address and mobile number before you can continue.
      </p>
    </header>
  );

  if (statusQuery.isPending) {
    return (
      <div className={styles.page}>
        {header}
        <div className={styles.loading} aria-busy="true" aria-label="Loading verification status">
          <Skeleton height="var(--space-16)" />
          <Skeleton height="var(--space-16)" />
        </div>
      </div>
    );
  }

  if (statusQuery.isError) {
    const sessionEnded = statusQuery.error.kind === 'unauthorized';
    return (
      <div className={styles.page}>
        {header}
        {sessionEnded ? (
          <Alert status="warning" title="No registration in progress">
            {VERIFICATION_MESSAGES.sessionEnded} <Link to={ROUTES.REGISTER}>Register</Link> or{' '}
            <Link to={ROUTES.CONTACT}>contact support</Link> if you already have an account.
          </Alert>
        ) : (
          <ErrorState
            title="Verification status could not be loaded"
            message={statusQuery.error.userMessage}
            onRetry={() => void statusQuery.refetch()}
            retrying={statusQuery.isFetching}
          />
        )}
      </div>
    );
  }

  const status = statusQuery.data;
  return (
    <div className={styles.page}>
      {header}
      {registration && (
        <Alert status="success" title="Your account has been created">
          {registration.category.status === 'ASSIGNED' ? (
            <>
              Your category: <strong>{registration.category.name}</strong>.
            </>
          ) : (
            'An administrator will assign your category.'
          )}
        </Alert>
      )}
      {status.channels.map((channel) =>
        channel.type === 'mobile' && env.msg91Widget ? (
          <Msg91MobilePanel key={channel.type} channel={channel} widget={env.msg91Widget} />
        ) : (
          <ContactChannelPanel
            key={channel.type}
            channel={channel}
            policy={status.policy}
            receivedAt={statusQuery.dataUpdatedAt}
            onStale={refresh}
          />
        ),
      )}
      <NextStep status={status} />
    </div>
  );
}

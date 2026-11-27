import { Link } from 'react-router';
import { ArrowRight, Ticket } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Section } from '@/components/marketing/Section';
import { useRegistrationFee } from '@/hooks/use-public-site-queries';
import { type RegistrationFee } from '@/types/public-site';

import styles from './FeeSection.module.css';

/** Formats the fee in the visitor's locale; an unknown currency code falls back to plain text. */
function formatFee({ amount, currency }: RegistrationFee): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/**
 * Fee: the registration fee, read from the configuration service (OES-26). It is never
 * hardcoded. Until the backend publishes it, the card says it will be announced.
 */
export function FeeSection() {
  return (
    <Section
      id="fee"
      eyebrow="Registration fee"
      title="Know the cost up front"
      description="The current registration fee, as set by the program, so you can plan before you register."
      tone="muted"
    >
      <Reveal className={styles.wrap}>
        <div className={styles.card}>
          <span className={styles.icon} aria-hidden="true">
            <Ticket />
          </span>
          <FeeValue />
          <CtaLink to={ROUTES.REGISTER} trailingIcon={<ArrowRight />}>
            Register now
          </CtaLink>
          <p className={styles.note}>
            Read the <Link to={ROUTES.REFUND_POLICY}>refund policy</Link> before you pay.
          </p>
        </div>
      </Reveal>
    </Section>
  );
}

function FeeValue() {
  const { data: fee, isPending, isError, refetch, isFetching } = useRegistrationFee();

  if (isPending) {
    return (
      <div className={styles.value} aria-busy="true" aria-label="Loading registration fee">
        <Skeleton variant="block" width="var(--size-avatar-lg)" />
        <Skeleton variant="block" width="60%" height="var(--size-control-lg)" />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="We couldn't load the current fee"
        message="Please check your connection and try again."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );
  }

  if (!fee) {
    return (
      <div className={styles.value}>
        <span className={styles.label}>Registration fee</span>
        <span className={styles.announce}>To be announced</span>
        <span className={styles.caption}>The fee will appear here as soon as it is published.</span>
      </div>
    );
  }

  return (
    <div className={styles.value}>
      <span className={styles.label}>Registration fee</span>
      <span className={styles.amount}>{formatFee(fee)}</span>
      <span className={styles.caption}>Payment is collected during registration.</span>
    </div>
  );
}

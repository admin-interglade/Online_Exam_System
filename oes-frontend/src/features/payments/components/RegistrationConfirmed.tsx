import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { ArrowRight, CircleCheck, GraduationCap, ListChecks, Star } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { SupportCard } from '@/components/common/SupportCard';
import { type PaymentStatusDetails, type PaymentVerification } from '@/types/payments';

import { type CompetitionSummary } from '../competition-summary';
import { formatAccountStatus } from '../payment-model';
import { TrustRow } from './PaymentConfirmation';

import styles from '../Payments.module.css';

export interface RegistrationConfirmedProps {
  studentName: string | null;
  details: PaymentStatusDetails | undefined;
  verification: PaymentVerification | null;
  competition: CompetitionSummary | null;
}

const NEXT_STEPS = [
  'Open your study materials from the student dashboard.',
  'Watch your email and notifications for your exam access details before the exam window opens.',
  'Complete a practice test to get familiar with the platform.',
] as const;

/**
 * "You're Registered!" (Figma), shown after the student continues from a confirmed payment.
 * Everything shown is the backend's: the competition comes from the student dashboard.
 */
export function RegistrationConfirmed({
  studentName,
  details,
  verification,
  competition,
}: RegistrationConfirmedProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Opened from a button on the previous screen: move focus (and the view) to the new heading.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  const accountStatus = details?.accountStatus ?? verification?.accountStatus ?? null;
  const rows = [
    ...(studentName ? [{ label: 'Student name', value: studentName }] : []),
    ...(competition ? [{ label: 'Competition dates', value: competition.dates }] : []),
    ...(accountStatus
      ? [{ label: 'Account status', value: formatAccountStatus(accountStatus) }]
      : []),
    ...(details ? [{ label: 'Payment reference', value: details.paymentId }] : []),
  ];

  return (
    <section aria-label="Registration confirmation" className={styles.result}>
      <div className={styles.resultBadge}>
        <span className={styles.resultIcon}>
          <GraduationCap aria-hidden="true" />
        </span>
        <span className={styles.resultStar} aria-hidden="true">
          <Star />
        </span>
      </div>
      <h1 ref={headingRef} className={styles.resultTitle} tabIndex={-1}>
        You&apos;re Registered!
      </h1>
      <p className={styles.resultSubtitle}>
        Your registration for the mathematics competition is confirmed.
      </p>

      <div className={styles.resultCard}>
        <div className={styles.resultHeader}>
          <div>
            <p className={styles.resultEyebrow}>Competition name</p>
            <p className={styles.resultName}>{competition?.title ?? 'Mathematics competition'}</p>
          </div>
          <span className={styles.confirmedBadge}>
            <CircleCheck aria-hidden="true" /> Confirmed
          </span>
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
          <div className={styles.nextSteps}>
            <h2 className={styles.nextStepsTitle}>
              <ListChecks aria-hidden="true" /> Next Steps
            </h2>
            <ol>
              {NEXT_STEPS.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          </div>
          <CtaLink to={ROUTES.DASHBOARD} trailingIcon={<ArrowRight />}>
            Go to Student Home
          </CtaLink>
          <Link to={ROUTES.EXAM_CALENDAR} className={styles.secondaryCta}>
            View Competition Details
          </Link>
        </div>
      </div>

      <SupportCard
        className={styles.resultSupport}
        to={ROUTES.FAQ}
        title="Have questions about the competition?"
        description="Check our FAQ or contact our coordination team"
      />
      <TrustRow labels={['SSL secured', 'Verified competition']} />
    </section>
  );
}

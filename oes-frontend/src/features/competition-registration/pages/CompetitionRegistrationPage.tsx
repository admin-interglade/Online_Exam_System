import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { SupportCard } from '@/components/common/SupportCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { REGISTRATION_PAYMENT_PATH } from '@/features/payments/paths';
import { useRegisterForCompetition } from '@/hooks/use-competition-registration';
import { useRegistrationFee } from '@/hooks/use-registration-payment';
import { useStudentDashboard } from '@/hooks/use-student-dashboard';
import { useStudentProfile } from '@/hooks/use-student-profile';

import { CompetitionPanel } from '../components/CompetitionPanel';
import { EnrollmentForm } from '../components/EnrollmentForm';

import styles from '../CompetitionRegistration.module.css';

/**
 * Competition registration (Figma "Competition Registration"), opened with Enroll on the
 * student dashboard. The exam comes from the dashboard, the prefill from the profile and the
 * fee from the payment API; submitting creates the registration, then the payment page opens.
 */
export function CompetitionRegistrationPage() {
  const { examId = '' } = useParams();
  const navigate = useNavigate();
  const dashboard = useStudentDashboard();
  const profile = useStudentProfile();
  const fee = useRegistrationFee();
  const registration = useRegisterForCompetition(examId);

  const header = (
    <header className={styles.header}>
      <Link to={ROUTES.DASHBOARD} className={styles.backLink}>
        <ArrowLeft aria-hidden="true" /> Back to Dashboard
      </Link>
      <h1 className={styles.title}>Register for the Mathematics Competition</h1>
      <p className={styles.subtitle}>
        Complete your details to secure your place in the competition.
      </p>
    </header>
  );

  if (dashboard.isPending || profile.isPending) {
    return (
      <div className={styles.page}>
        {header}
        <div className={styles.layout} aria-busy="true" aria-label="Loading the registration form">
          <Skeleton height="var(--size-dashboard-hero-min)" />
          <Skeleton height="var(--size-dashboard-hero-min)" />
        </div>
      </div>
    );
  }

  if (dashboard.isError || profile.isError) {
    const failed = dashboard.isError ? dashboard : profile;
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="We couldn't load the registration form"
          message={failed.error?.userMessage ?? 'Please try again.'}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      </div>
    );
  }

  const exam = dashboard.data.upcomingExam;
  if (!exam || exam.id !== examId || exam.windowStatus === 'CLOSED') {
    return (
      <div className={styles.page}>
        {header}
        <Alert status="info" title="Registration is not open for this competition">
          This competition is not open for registration right now. Upcoming competitions you can
          enroll in appear on your <Link to={ROUTES.DASHBOARD}>dashboard</Link>.
        </Alert>
      </div>
    );
  }

  const alreadyPaid = fee.data?.paymentStatus === 'SUCCESS';

  return (
    <div className={styles.page}>
      {header}
      <div className={styles.layout}>
        <div className={styles.formCard}>
          {alreadyPaid ? (
            <Alert status="success" title="You're already registered">
              Your registration fee for this competition is paid.{' '}
              <Link to={REGISTRATION_PAYMENT_PATH}>View your registration</Link>
            </Alert>
          ) : (
            <EnrollmentForm
              profile={profile.data}
              paymentPath={REGISTRATION_PAYMENT_PATH}
              onRegister={async (request) => {
                await registration.mutateAsync(request);
                // Replace, so Back from the payment page does not resubmit this form.
                await navigate(REGISTRATION_PAYMENT_PATH, { replace: true });
              }}
            />
          )}
        </div>
        <aside className={styles.aside} aria-label="About the competition">
          <CompetitionPanel exam={exam} fee={fee.data ?? null} />
          <SupportCard
            title="Need help with registration?"
            description="Chat with our student support team"
          />
        </aside>
      </div>
    </div>
  );
}

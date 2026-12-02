import { Link, Navigate } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useRegisterStudent, useRegistrationOptions } from '@/hooks/use-registration-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { RegistrationForm } from '../components/RegistrationForm';
import { REGISTRATION_PATHS, type VerifyPageState } from '../paths';

import styles from '../Registration.module.css';

function closedOrFailedMessage(error: unknown): string {
  const apiError = normalizeApiError(error);
  return apiError.code === 'SERVICE_UNAVAILABLE'
    ? 'Registration is not open yet. Please check back later.'
    : apiError.userMessage;
}

/** Student self-registration page (OES-33): options → form → contact verification (OES-34). */
export function RegisterPage() {
  const optionsQuery = useRegistrationOptions();
  const registration = useRegisterStudent();

  if (registration.data) {
    const state: VerifyPageState = { registration: registration.data };
    // Replace, so Back does not return to a submitted form.
    return <Navigate to={REGISTRATION_PATHS.VERIFY} replace state={state} />;
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Student registration</h1>
        <p className={styles.muted}>
          Create your account to take practice tests and exams. Already registered?{' '}
          <Link to={ROUTES.LOGIN}>Sign in</Link>
        </p>
      </header>

      {optionsQuery.isPending ? (
        <div className={styles.loading} aria-busy="true" aria-label="Loading the registration form">
          <Skeleton height="var(--size-control-lg)" />
          <Skeleton height="var(--size-control-lg)" />
          <Skeleton height="var(--size-control-lg)" />
        </div>
      ) : optionsQuery.isError ? (
        <ErrorState
          title="The registration form could not be loaded"
          message={closedOrFailedMessage(optionsQuery.error)}
          onRetry={() => void optionsQuery.refetch()}
          retrying={optionsQuery.isFetching}
        />
      ) : (
        <RegistrationForm
          options={optionsQuery.data}
          onRegister={registration.mutateAsync}
          onSchoolListStale={() => void optionsQuery.refetch()}
        />
      )}
    </div>
  );
}

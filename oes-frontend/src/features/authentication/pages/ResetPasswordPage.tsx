import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { useResetPassword } from '@/hooks/use-password-recovery';
import { DEFAULT_RECOVERY_POLICY } from '@/services/auth/password-recovery-service';

import { ResetPasswordForm } from '../components/ResetPasswordForm';
import {
  describeResetFailure,
  isWellFormedResetToken,
  RECOVERY_MESSAGES,
  toResetRequest,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

/**
 * Opened from the emailed reset link (`/reset-password?token=…`, R4).
 *
 * The token is read once into memory and immediately removed from the address bar and the
 * history entry, so it is not left in browser history, bookmarks or screenshots. It is never
 * written to storage, and it is sent only in the request body. There is no separate
 * "check the link" endpoint, so the backend validates the token on submission; an obviously
 * malformed link is reported straight away.
 */
export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const reset = useResetPassword();
  const [token] = useState(() => searchParams.get('token'));
  const [linkInvalid, setLinkInvalid] = useState(() => !isWellFormedResetToken(token));

  useEffect(() => {
    if (searchParams.has('token')) void navigate(pathname, { replace: true });
  }, [navigate, pathname, searchParams]);

  const goToLogin = () =>
    navigate(ROUTES.LOGIN, {
      replace: true,
      state: { reason: 'password-reset' } satisfies LoginRedirectState,
    });

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Choose a new password</h1>
        {!linkInvalid && (
          <p className={styles.muted}>
            After you reset it, you&apos;ll be signed out everywhere and can sign in with the new
            password.
          </p>
        )}
      </header>

      {linkInvalid || !isWellFormedResetToken(token) ? (
        <Alert status="error" title="This link can't be used">
          {RECOVERY_MESSAGES.linkInvalid}{' '}
          <Link to={ROUTES.FORGOT_PASSWORD}>Request a new reset link</Link>
        </Alert>
      ) : (
        <ResetPasswordForm
          policy={DEFAULT_RECOVERY_POLICY}
          withCode={false}
          describeFailure={(error) => describeResetFailure(error, 'email')}
          onSubmit={async (values) => {
            try {
              await reset.mutateAsync(toResetRequest(values, { method: 'email', token }));
            } catch (error: unknown) {
              // Invalid, expired or used: switch to the "request a new link" state.
              if (describeResetFailure(error, 'email').kind === 'credential') setLinkInvalid(true);
              throw error;
            }
            await goToLogin();
          }}
        />
      )}

      <p className={styles.footer}>
        <Link to={ROUTES.LOGIN}>
          <ArrowLeft aria-hidden="true" size="1em" /> Back to sign in
        </Link>
      </p>
    </div>
  );
}

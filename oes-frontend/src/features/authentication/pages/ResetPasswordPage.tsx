import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { useResetPassword } from '@/hooks/use-password-recovery';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';
import { DEFAULT_RECOVERY_POLICY } from '@/services/auth/password-recovery-service';

import { AuthPageHeader } from '../components/AuthPageHeader';
import { PasswordUpdatedPanel } from '../components/PasswordUpdatedPanel';
import { ResetPasswordForm } from '../components/ResetPasswordForm';
import {
  describeResetFailure,
  isWellFormedResetToken,
  RECOVERY_MESSAGES,
  RECOVERY_STEPS,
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
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (searchParams.has('token')) void navigate(pathname, { replace: true });
  }, [navigate, pathname, searchParams]);

  if (done) return <PasswordUpdatedPanel />;
  return (
    <NewPasswordStep
      linkInvalid={linkInvalid || !isWellFormedResetToken(token)}
      onSubmit={async (values) => {
        if (!isWellFormedResetToken(token)) return;
        try {
          await reset.mutateAsync(toResetRequest(values, { method: 'email', token }));
        } catch (error: unknown) {
          // Invalid, expired or used: switch to the "request a new link" state.
          if (describeResetFailure(error, 'email').kind === 'credential') setLinkInvalid(true);
          throw error;
        }
        setDone(true);
      }}
    />
  );
}

function NewPasswordStep({
  linkInvalid,
  onSubmit,
}: {
  linkInvalid: boolean;
  onSubmit: Parameters<typeof ResetPasswordForm>[0]['onSubmit'];
}) {
  useAuthHero(
    'Choose a strong new password.',
    'Keep your competition levels, rank and earned badges safe with a fresh password.',
  );

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Back to Sign in', to: ROUTES.LOGIN }}
        step={{ current: 3, total: RECOVERY_STEPS }}
        title="Create new password"
        description={
          linkInvalid
            ? undefined
            : "After you reset it, you'll be signed out everywhere and can sign in with the new password."
        }
      />

      {linkInvalid ? (
        <Alert status="error" title="This link can't be used">
          {RECOVERY_MESSAGES.linkInvalid}{' '}
          <Link to={ROUTES.FORGOT_PASSWORD}>Request a new reset link</Link>
        </Alert>
      ) : (
        <ResetPasswordForm
          policy={DEFAULT_RECOVERY_POLICY}
          describeFailure={(error) => describeResetFailure(error, 'email')}
          onSubmit={onSubmit}
        />
      )}
    </div>
  );
}

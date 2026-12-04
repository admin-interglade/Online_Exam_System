import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { useAcceptInvitation } from '@/hooks/use-school-queries';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';
import { normalizeApiError } from '@/services/api/api-error';
import { DEFAULT_RECOVERY_POLICY } from '@/services/auth/password-recovery-service';

import { AuthPageHeader } from '../components/AuthPageHeader';
import { ResetPasswordForm } from '../components/ResetPasswordForm';
import {
  describeRequestFailure,
  isWellFormedResetToken,
  RECOVERY_MESSAGES,
  type ResetFailure,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

const INVITATION_INVALID =
  'This invitation link is invalid, has expired or has already been used. Ask the person who invited you to send a new invitation.';

const LABELS = {
  form: 'Set your password',
  submit: 'Set password',
  submitting: 'Setting password…',
  failureTitle: "Couldn't set your password",
};

function describeFailure(error: unknown): ResetFailure {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'INVITATION_INVALID')
    return { kind: 'credential', message: INVITATION_INVALID };
  if (
    apiError.kind === 'validation' &&
    apiError.fieldErrors.some(({ field }) => field.endsWith('newPassword'))
  ) {
    return { kind: 'password', message: RECOVERY_MESSAGES.passwordRejected };
  }
  return { kind: 'other', message: describeRequestFailure(error) };
}

/**
 * Opened from an admin invitation email (`/accept-invitation?token=…`, oes-backend ADR 0008).
 * Like the reset link, the token is read once into memory and removed from the address bar and
 * history straight away; it is only ever sent in the request body. The backend checks it on
 * submit. Setting the password signs nobody in: the admin signs in next.
 */
export function AcceptInvitationPage() {
  const [searchParams] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const accept = useAcceptInvitation();
  const [token] = useState(() => searchParams.get('token'));
  const [linkInvalid, setLinkInvalid] = useState(() => !isWellFormedResetToken(token));
  useAuthHero(
    'Welcome aboard.',
    'Set a password for your School Admin account to manage your students and their competition.',
  );

  useEffect(() => {
    if (searchParams.has('token')) void navigate(pathname, { replace: true });
  }, [navigate, pathname, searchParams]);

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Go to sign in', to: ROUTES.LOGIN }}
        title="Set up your account"
        description={
          linkInvalid
            ? undefined
            : 'You were invited as a School Admin. Choose a password, then sign in with your email address.'
        }
      />

      {linkInvalid || !isWellFormedResetToken(token) ? (
        <Alert status="error" title="This link can't be used">
          {INVITATION_INVALID}
        </Alert>
      ) : (
        <ResetPasswordForm
          policy={DEFAULT_RECOVERY_POLICY}
          labels={LABELS}
          describeFailure={describeFailure}
          onSubmit={async (values) => {
            try {
              await accept.mutateAsync({
                token,
                newPassword: values.newPassword,
                confirmPassword: values.confirmPassword,
              });
            } catch (error: unknown) {
              if (describeFailure(error).kind === 'credential') setLinkInvalid(true);
              throw error;
            }
            await navigate(ROUTES.LOGIN, {
              replace: true,
              state: { reason: 'invitation-accepted' } satisfies LoginRedirectState,
            });
          }}
        />
      )}
    </div>
  );
}

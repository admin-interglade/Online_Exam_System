import { Link, useLocation } from 'react-router';

import { SESSION_EXPIRED_MESSAGE, SESSION_IDLE_MESSAGE } from '@/app/providers/app-services';
import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { useLogin } from '@/hooks/use-login';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';

import { AuthPageHeader } from '../components/AuthPageHeader';
import { LoginForm } from '../components/LoginForm';
import { RECOVERY_MESSAGES } from '../password-recovery-model';

import styles from '../Authentication.module.css';

/**
 * Sign-in page (OES-35). After a successful login the guest route redirects on its own: back to
 * the page the user was going to, or to the dashboard for the role the backend assigned.
 */
export function LoginPage() {
  const state = useLocation().state as LoginRedirectState | null;
  const login = useLogin();
  useAuthHero(
    'Welcome back, mathematician.',
    'Pick up your levels, check your rank and take your next attempt.',
  );

  return (
    <div className={styles.page}>
      <AuthPageHeader
        title="Sign in"
        backToHome
        description={
          <>
            New here? <Link to={ROUTES.REGISTER}>Create an account</Link>
          </>
        }
      />
      {state?.reason === 'expired' && <Alert status="warning">{SESSION_EXPIRED_MESSAGE}</Alert>}
      {state?.reason === 'idle' && <Alert status="warning">{SESSION_IDLE_MESSAGE}</Alert>}
      {state?.reason === 'signed-out' && (
        <Alert status="info">You have signed out. Sign in again to continue.</Alert>
      )}
      {state?.reason === 'password-changed' && (
        <Alert status="success" title="Password changed">
          Your password has been changed and you have been signed out everywhere. Sign in with your
          new password.
        </Alert>
      )}
      {state?.reason === 'password-reset' && (
        <Alert status="success" title="Password reset">
          {RECOVERY_MESSAGES.resetDone}
        </Alert>
      )}
      {state?.reason === 'invitation-accepted' && (
        <Alert status="success" title="Password set">
          Your account is ready. Sign in with your email address and the password you chose.
        </Alert>
      )}
      <LoginForm onLogin={login.mutateAsync} />
      <p className={styles.footer}>
        Need help? <Link to={ROUTES.CONTACT}>Contact support</Link>
      </p>
    </div>
  );
}

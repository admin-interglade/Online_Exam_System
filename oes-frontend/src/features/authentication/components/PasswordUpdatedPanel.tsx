import { Link, useNavigate } from 'react-router';
import { CheckCircle2, ShieldCheck } from 'lucide-react';

import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';

import { AuthPageHeader } from './AuthPageHeader';

import styles from '../Authentication.module.css';

/** Final recovery step: the password was reset and every session was signed out. */
export function PasswordUpdatedPanel() {
  const navigate = useNavigate();
  useAuthHero(
    "You're all set, mathematician!",
    'Your account is secure. Jump right back in to pick up your levels and check your rank.',
  );

  return (
    <div className={styles.page}>
      <span className={styles.doneIcon} aria-hidden="true">
        <CheckCircle2 />
      </span>
      <AuthPageHeader
        title="Password updated"
        description="Your password has been reset successfully. Use your new password next time you sign in."
      />
      <p className={styles.successBox} role="status">
        <ShieldCheck aria-hidden="true" />
        <span>All active sessions have been signed out. Sign in again with your new password.</span>
      </p>
      <div className={styles.actions}>
        <Button
          size="lg"
          fullWidth
          className={styles.submit}
          onClick={() => void navigate(ROUTES.LOGIN, { replace: true })}
        >
          Back to Sign In
        </Button>
        <p className={styles.inline}>
          Or <Link to={FREE_QUIZ_ENTRY}>play the free quiz</Link> without signing in
        </p>
      </div>
    </div>
  );
}

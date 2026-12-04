import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { MailCheck } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { Button } from '@/components/buttons/Button';
import { useRequestPasswordReset } from '@/hooks/use-password-recovery';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';
import { DEFAULT_RECOVERY_POLICY } from '@/services/auth/password-recovery-service';
import { type ForgotPasswordRequest } from '@/types/password-recovery';

import { AuthPageHeader } from '../components/AuthPageHeader';
import { ForgotPasswordForm } from '../components/ForgotPasswordForm';
import { RECOVERY_MESSAGES, RECOVERY_STEPS } from '../password-recovery-model';
import { type CodeResetState } from '../recovery-state';

import styles from '../Authentication.module.css';

/**
 * Forgot Password (R3), step 1 of recovery. The confirmation is the same whether or not an
 * account uses the details entered: the backend answers identically, and so does this page.
 * Mobile numbers continue to the code step; email addresses get a reset link.
 */
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const request = useRequestPasswordReset();
  const [linkSent, setLinkSent] = useState<{ ttlMinutes: number; email: string } | null>(null);
  const methods = env.passwordRecoveryMethods;

  const onRequest = async (values: ForgotPasswordRequest) => {
    const result = await request.mutateAsync(values);
    if (result.method === 'email') {
      setLinkSent({ ttlMinutes: result.policy.linkTtlMinutes, email: values.identifier });
      return;
    }
    const state: CodeResetState = {
      identifier: values.identifier,
      policy: result.policy,
      sentAt: Date.now(),
    };
    await navigate(ROUTES.RESET_PASSWORD_CODE, { state });
  };

  if (linkSent) {
    return (
      <LinkSentStep
        {...linkSent}
        onRetry={() => {
          setLinkSent(null);
        }}
      />
    );
  }

  return (
    <RequestStep methods={methods}>
      <ForgotPasswordForm
        methods={methods}
        otpLength={DEFAULT_RECOVERY_POLICY.otpLength}
        onRequest={onRequest}
      />
    </RequestStep>
  );
}

function RequestStep({ methods, children }: { methods: readonly string[]; children: ReactNode }) {
  useAuthHero(
    "Let's get you back in, mathematician.",
    'We’ll verify your account in a few quick steps so you can return to your challenges and leaderboard.',
  );
  const linked =
    methods.length > 1
      ? 'the email address or mobile number'
      : methods[0] === 'mobile'
        ? 'the mobile number'
        : 'the email address';

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Back to Sign in', to: ROUTES.LOGIN }}
        step={{ current: 1, total: RECOVERY_STEPS }}
        title="Reset password"
        description={`Enter ${linked} linked to your account.`}
      />
      {children}
      <p className={styles.footer}>
        Remembered your password? <Link to={ROUTES.LOGIN}>Sign in</Link>
      </p>
    </div>
  );
}

function LinkSentStep({
  ttlMinutes,
  email,
  onRetry,
}: {
  ttlMinutes: number;
  email: string;
  onRetry: () => void;
}) {
  useAuthHero(
    'Check your inbox, mathematician.',
    'Open the link we emailed you to choose a new password and get back to your challenges.',
  );

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Change email or mobile', onClick: onRetry }}
        step={{ current: 2, total: RECOVERY_STEPS }}
        title="Check your email"
        description={
          <>
            Reset link requested for <span className={styles.identifier}>{email}</span>
          </>
        }
      />
      <p className={styles.infoBox} role="status">
        <MailCheck aria-hidden="true" />
        <span>{RECOVERY_MESSAGES.linkSent(ttlMinutes)}</span>
      </p>
      <div className={styles.actions}>
        <Button size="lg" fullWidth variant="secondary" className={styles.submit} onClick={onRetry}>
          Didn&apos;t get it? Try again
        </Button>
      </div>
      <p className={styles.footer}>
        Remembered your password? <Link to={ROUTES.LOGIN}>Sign in</Link>
      </p>
    </div>
  );
}

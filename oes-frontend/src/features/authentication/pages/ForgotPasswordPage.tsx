import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, RotateCw } from 'lucide-react';

import { env } from '@/app/configuration/env';
import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { useRequestPasswordReset } from '@/hooks/use-password-recovery';
import { type ForgotPasswordRequest } from '@/types/password-recovery';

import { ForgotPasswordForm } from '../components/ForgotPasswordForm';
import { RECOVERY_MESSAGES } from '../password-recovery-model';
import { type CodeResetState } from '../recovery-state';

import styles from '../Authentication.module.css';

/**
 * Forgot Password (R3). The confirmation is the same whether or not an account uses the
 * details entered: the backend answers identically, and so does this page.
 */
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const request = useRequestPasswordReset();
  const [linkSent, setLinkSent] = useState<{ ttlMinutes: number } | null>(null);
  const methods = env.passwordRecoveryMethods;

  const onRequest = async (values: ForgotPasswordRequest) => {
    const result = await request.mutateAsync(values);
    if (result.method === 'email') {
      setLinkSent({ ttlMinutes: result.policy.linkTtlMinutes });
      return;
    }
    const state: CodeResetState = {
      identifier: values.identifier,
      policy: result.policy,
      sentAt: Date.now(),
    };
    await navigate(ROUTES.RESET_PASSWORD_CODE, { state });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Forgot your password?</h1>
        <p className={styles.muted}>
          {methods.length > 1
            ? 'Reset it with the email address or mobile number of your account.'
            : methods[0] === 'mobile'
              ? 'Reset it with the mobile number of your account.'
              : 'Reset it with the email address of your account.'}
        </p>
      </header>

      {linkSent ? (
        <div className={styles.actions}>
          <Alert status="success" title="Check your email">
            {RECOVERY_MESSAGES.linkSent(linkSent.ttlMinutes)}
          </Alert>
          <Button
            variant="secondary"
            leadingIcon={<RotateCw aria-hidden="true" />}
            onClick={() => {
              setLinkSent(null);
            }}
          >
            Didn&apos;t get it? Try again
          </Button>
        </div>
      ) : (
        <ForgotPasswordForm methods={methods} onRequest={onRequest} />
      )}

      <p className={styles.footer}>
        <Link to={ROUTES.LOGIN}>
          <ArrowLeft aria-hidden="true" size="1em" /> Back to sign in
        </Link>
      </p>
    </div>
  );
}

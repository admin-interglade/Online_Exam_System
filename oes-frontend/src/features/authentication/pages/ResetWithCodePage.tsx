import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { useRequestPasswordReset, useResetPassword } from '@/hooks/use-password-recovery';

import { ResendCodeControl } from '../components/ResendCodeControl';
import { ResetPasswordForm } from '../components/ResetPasswordForm';
import {
  describeRequestFailure,
  describeResetFailure,
  RECOVERY_MESSAGES,
  toResetRequest,
} from '../password-recovery-model';
import { isCodeResetState } from '../recovery-state';

import styles from '../Authentication.module.css';

/**
 * Mobile recovery (R3 + R4): the SMS code and a new password are sent together to
 * reset-password, as the approved API has no separate code-check endpoint. The code is never
 * shown or stored here; whether it is right is decided only by the backend.
 */
export function ResetWithCodePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const reset = useResetPassword();
  const resend = useRequestPasswordReset();
  const state = isCodeResetState(location.state) ? location.state : null;
  const [sentAt, setSentAt] = useState(() => state?.sentAt ?? 0);
  const [resendsLeft, setResendsLeft] = useState(() => state?.policy.maxResends ?? 0);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Opened directly (no request made in this tab): start from the Forgot Password page.
  if (!state) return <Navigate to={ROUTES.FORGOT_PASSWORD} replace />;
  const { identifier, policy } = state;

  const onResend = () => {
    setNotice(null);
    resend.mutate(
      { method: 'mobile', identifier },
      {
        onSuccess: () => {
          setSentAt(Date.now());
          setResendsLeft((left) => Math.max(0, left - 1));
          setNotice({ ok: true, text: RECOVERY_MESSAGES.codeResent });
        },
        onError: (error) => {
          setNotice({ ok: false, text: describeRequestFailure(error) });
        },
      },
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Enter your code</h1>
        <p className={styles.muted}>
          {RECOVERY_MESSAGES.codeSent} Number entered:{' '}
          <span className={styles.identifier}>{identifier}</span>
        </p>
      </header>

      {notice && <Alert status={notice.ok ? 'success' : 'error'}>{notice.text}</Alert>}

      <ResetPasswordForm
        policy={policy}
        withCode
        describeFailure={(error) => describeResetFailure(error, 'mobile')}
        codeExtras={
          <ResendCodeControl
            key={sentAt}
            sentAt={sentAt}
            cooldownSeconds={policy.resendCooldownSeconds}
            resendsLeft={resendsLeft}
            sending={resend.isPending}
            onResend={onResend}
          />
        }
        onSubmit={async (values) => {
          setNotice(null);
          await reset.mutateAsync(toResetRequest(values, { method: 'mobile', identifier }));
          await navigate(ROUTES.LOGIN, {
            replace: true,
            state: { reason: 'password-reset' } satisfies LoginRedirectState,
          });
        }}
      />

      <p className={styles.footer}>
        <Link to={ROUTES.FORGOT_PASSWORD}>
          <ArrowLeft aria-hidden="true" size="1em" /> Use a different number or method
        </Link>
        <span aria-hidden="true"> · </span>
        <Link to={ROUTES.LOGIN}>Back to sign in</Link>
      </p>
    </div>
  );
}

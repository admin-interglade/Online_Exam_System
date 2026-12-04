import { type ReactNode, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { MailCheck } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { useRequestPasswordReset, useResetPassword } from '@/hooks/use-password-recovery';
import { useAuthHero } from '@/layouts/AuthLayout/auth-hero';
import { type RecoveryPolicy } from '@/types/password-recovery';

import { AuthPageHeader } from '../components/AuthPageHeader';
import { OtpCodeField } from '../components/OtpCodeField';
import { PasswordUpdatedPanel } from '../components/PasswordUpdatedPanel';
import { ResendCodeControl } from '../components/ResendCodeControl';
import { ResetPasswordForm } from '../components/ResetPasswordForm';
import {
  describeRequestFailure,
  describeResetFailure,
  RECOVERY_MESSAGES,
  RECOVERY_STEPS,
  toResetRequest,
  validateOtp,
} from '../password-recovery-model';
import { isCodeResetState } from '../recovery-state';

import styles from '../Authentication.module.css';

type Step = 'code' | 'password' | 'done';
type Notice = { ok: boolean; text: string };

/**
 * Mobile recovery (R3 + R4) in two screens: the SMS code (step 2), then a new password
 * (step 3). The approved API has no separate code-check endpoint, so the code is only held in
 * memory between the two screens and sent together with the new password; a wrong code is
 * reported then, and the user is taken back to retype it. The code is never stored.
 */
export function ResetWithCodePage() {
  const location = useLocation();
  const reset = useResetPassword();
  const resend = useRequestPasswordReset();
  const state = isCodeResetState(location.state) ? location.state : null;
  const [step, setStep] = useState<Step>('code');
  const [code, setCode] = useState('');
  const [sentAt, setSentAt] = useState(() => state?.sentAt ?? 0);
  const [resendsLeft, setResendsLeft] = useState(() => state?.policy.maxResends ?? 0);
  const [notice, setNotice] = useState<Notice | null>(null);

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
          setCode('');
          setNotice({ ok: true, text: RECOVERY_MESSAGES.codeResent });
        },
        onError: (error) => {
          setNotice({ ok: false, text: describeRequestFailure(error) });
        },
      },
    );
  };

  if (step === 'done') return <PasswordUpdatedPanel />;

  if (step === 'password') {
    return (
      <PasswordStep
        policy={policy}
        onBack={() => {
          setStep('code');
        }}
        onSubmit={async (values) => {
          try {
            await reset.mutateAsync(
              toResetRequest({ ...values, otp: code }, { method: 'mobile', identifier }),
            );
          } catch (error: unknown) {
            // A wrong, expired or used code must be retyped, never resubmitted as is.
            if (describeResetFailure(error, 'mobile').kind === 'credential') {
              setCode('');
              setNotice({ ok: false, text: RECOVERY_MESSAGES.codeInvalid });
              setStep('code');
              return;
            }
            throw error;
          }
          setStep('done');
        }}
      />
    );
  }

  return (
    <CodeStep
      identifier={identifier}
      policy={policy}
      code={code}
      notice={notice}
      onCodeChange={setCode}
      onContinue={() => {
        setNotice(null);
        setStep('password');
      }}
      resend={
        <ResendCodeControl
          key={sentAt}
          sentAt={sentAt}
          cooldownSeconds={policy.resendCooldownSeconds}
          resendsLeft={resendsLeft}
          sending={resend.isPending}
          onResend={onResend}
        />
      }
    />
  );
}

interface CodeStepProps {
  identifier: string;
  policy: RecoveryPolicy;
  code: string;
  notice: Notice | null;
  onCodeChange: (code: string) => void;
  onContinue: () => void;
  resend: ReactNode;
}

function CodeStep({
  identifier,
  policy,
  code,
  notice,
  onCodeChange,
  onContinue,
  resend,
}: CodeStepProps) {
  const [error, setError] = useState<string | undefined>();
  const minutes = Math.max(1, Math.round(policy.otpTtlSeconds / 60));
  useAuthHero(
    'Check your phone, mathematician.',
    `Enter the ${String(policy.otpLength)}-digit verification code we sent to confirm your account ownership.`,
  );

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Change email or mobile', to: ROUTES.FORGOT_PASSWORD }}
        step={{ current: 2, total: RECOVERY_STEPS }}
        title="Enter verification code"
        description={
          <>
            We sent a {policy.otpLength}-digit code to{' '}
            <span className={styles.identifier}>{identifier}</span> if an account uses this number.
          </>
        }
      />
      <p className={styles.infoBox}>
        <MailCheck aria-hidden="true" />
        <span>
          Code expires in {minutes} {minutes === 1 ? 'minute' : 'minutes'}. Only the latest code
          works.
        </span>
      </p>
      {notice && <Alert status={notice.ok ? 'success' : 'error'}>{notice.text}</Alert>}
      <form
        noValidate
        aria-label="Enter verification code"
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validateOtp(code, policy.otpLength);
          setError(problem);
          if (!problem) onContinue();
        }}
      >
        <OtpCodeField
          label={`${String(policy.otpLength)}-digit code`}
          length={policy.otpLength}
          value={code}
          error={error}
          focusOnMount
          onChange={(next) => {
            onCodeChange(next);
            if (error) setError(validateOtp(next, policy.otpLength));
          }}
        />
        {resend}
        <Button type="submit" size="lg" fullWidth className={styles.submit}>
          Verify &amp; Continue
        </Button>
      </form>
    </div>
  );
}

interface PasswordStepProps {
  policy: RecoveryPolicy;
  onBack: () => void;
  onSubmit: Parameters<typeof ResetPasswordForm>[0]['onSubmit'];
}

function PasswordStep({ policy, onBack, onSubmit }: PasswordStepProps) {
  useAuthHero(
    'Choose a strong new password.',
    'Keep your competition levels, rank and earned badges safe with a fresh password.',
  );

  return (
    <div className={styles.page}>
      <AuthPageHeader
        back={{ label: 'Back', onClick: onBack }}
        step={{ current: 3, total: RECOVERY_STEPS }}
        title="Create new password"
        description="Your new password must be different from your current password."
      />
      <ResetPasswordForm
        policy={policy}
        describeFailure={(error) => describeResetFailure(error, 'mobile')}
        onSubmit={onSubmit}
      />
    </div>
  );
}

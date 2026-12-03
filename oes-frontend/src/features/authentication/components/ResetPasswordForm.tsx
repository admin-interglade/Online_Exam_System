import { type ReactNode, useMemo } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type RecoveryPolicy } from '@/types/password-recovery';

import {
  EMPTY_NEW_PASSWORD,
  newPasswordValidation,
  type NewPasswordValues,
  type ResetFailure,
  sanitizeOtp,
} from '../password-recovery-model';
import { NewPasswordFields } from './NewPasswordFields';

import styles from '../Authentication.module.css';

export interface ResetPasswordFormProps {
  policy: RecoveryPolicy;
  /** Mobile recovery: show the SMS code field (its length comes from the policy). */
  withCode: boolean;
  /** Resolves on success; rejects with an ApiError otherwise. */
  onSubmit: (values: NewPasswordValues) => Promise<unknown>;
  /** Maps a rejection to our own copy; `credential` failures clear the code field. */
  describeFailure: (error: unknown) => ResetFailure;
  /** Extra content under the code field, e.g. the resend control. */
  codeExtras?: ReactNode;
  /** Wording for other flows that set a password (e.g. accepting an invitation). */
  labels?: { form: string; submit: string; submitting: string; failureTitle: string };
}

const RESET_LABELS = {
  form: 'Reset password',
  submit: 'Reset password',
  submitting: 'Resetting password…',
  failureTitle: "Couldn't reset your password",
};

/**
 * New password form for both recovery methods. Checks input shape for usability; the backend
 * decides whether the link or code is valid and enforces the full password policy. The submit
 * button is disabled while the request is in flight (double submits are also blocked by useForm).
 */
export function ResetPasswordForm({
  policy,
  withCode,
  onSubmit,
  describeFailure,
  codeExtras,
  labels = RESET_LABELS,
}: ResetPasswordFormProps) {
  const validate = useMemo(() => newPasswordValidation(policy, withCode), [policy, withCode]);
  const form = useForm<NewPasswordValues>({
    initialValues: EMPTY_NEW_PASSWORD,
    validate,
    onSubmit: async (values) => {
      try {
        await onSubmit(values);
      } catch (error: unknown) {
        // A wrong or used code must be retyped, never resubmitted as is.
        if (withCode && describeFailure(error).kind === 'credential') form.setFieldValue('otp', '');
        throw error;
      }
    },
  });
  const failure = form.submitError === null ? null : describeFailure(form.submitError);
  const otp = form.getInputProps('otp');

  return (
    <form
      noValidate
      aria-label={labels.form}
      aria-busy={form.isSubmitting}
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
      {withCode && (
        <>
          <TextInput
            label={`${String(policy.otpLength)}-digit code from the SMS`}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={'0'.repeat(policy.otpLength)}
            prefix={<KeyRound aria-hidden="true" />}
            className={styles.otpInput}
            required
            {...otp}
            // No maxLength: a pasted "123 456" must keep all its digits; sanitizing limits it.
            onChange={(event) => {
              form.setFieldValue('otp', sanitizeOtp(event.target.value, policy.otpLength));
            }}
          />
          {codeExtras}
        </>
      )}

      <NewPasswordFields form={form} policy={policy.password} />

      {failure && (
        <Alert
          status="error"
          title={failure.kind === 'password' ? 'Choose a different password' : labels.failureTitle}
        >
          {failure.message}
        </Alert>
      )}

      <Button
        type="submit"
        size="lg"
        fullWidth
        loading={form.isSubmitting}
        disabled={form.isSubmitting}
        leadingIcon={<ShieldCheck aria-hidden="true" />}
      >
        {form.isSubmitting ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}

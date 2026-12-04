import { useMemo } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { useForm } from '@/hooks/use-form';
import { type RecoveryPolicy } from '@/types/password-recovery';

import {
  EMPTY_NEW_PASSWORD,
  newPasswordValidation,
  type NewPasswordValues,
  type ResetFailure,
} from '../password-recovery-model';
import { NewPasswordFields } from './NewPasswordFields';

import styles from '../Authentication.module.css';

export interface ResetPasswordFormProps {
  policy: RecoveryPolicy;
  /** Resolves on success; rejects with an ApiError otherwise. `otp` is always empty here. */
  onSubmit: (values: NewPasswordValues) => Promise<unknown>;
  /** Maps a rejection to our own copy. */
  describeFailure: (error: unknown) => ResetFailure;
  /** Wording for other flows that set a password (e.g. accepting an invitation). */
  labels?: { form: string; submit: string; submitting: string; failureTitle: string };
}

const RESET_LABELS = {
  form: 'Reset password',
  submit: 'Update Password',
  submitting: 'Updating password…',
  failureTitle: "Couldn't reset your password",
};

/**
 * New password form used by every recovery path and by invitations. Checks input shape for
 * usability; the backend decides whether the link or code is valid and enforces the full
 * password policy. The SMS code, when there is one, is collected on the step before this.
 * The submit button is disabled while the request is in flight (useForm also blocks repeats).
 */
export function ResetPasswordForm({
  policy,
  onSubmit,
  describeFailure,
  labels = RESET_LABELS,
}: ResetPasswordFormProps) {
  const validate = useMemo(() => newPasswordValidation(policy, false), [policy]);
  const form = useForm<NewPasswordValues>({
    initialValues: EMPTY_NEW_PASSWORD,
    validate,
    onSubmit: async (values) => {
      await onSubmit(values);
    },
  });
  const failure = form.submitError === null ? null : describeFailure(form.submitError);

  return (
    <form
      noValidate
      aria-label={labels.form}
      aria-busy={form.isSubmitting}
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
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
        className={styles.submit}
        loading={form.isSubmitting}
        disabled={form.isSubmitting}
      >
        {form.isSubmitting ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}

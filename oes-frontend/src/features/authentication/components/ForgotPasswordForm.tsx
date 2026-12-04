import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type ForgotPasswordRequest, type PasswordRecoveryMethod } from '@/types/password-recovery';

import {
  describeRequestFailure,
  forgotPasswordValidation,
  type ForgotPasswordValues,
  inferRecoveryMethod,
  RECOVERY_LIMITS,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

export interface ForgotPasswordFormProps {
  /** Configured recovery methods. With both, the method follows from what is typed. */
  methods: readonly PasswordRecoveryMethod[];
  /** Length of the SMS code, for the hint. */
  otpLength: number;
  /** Resolves once the request is accepted; rejects with an ApiError otherwise. */
  onRequest: (request: ForgotPasswordRequest) => Promise<unknown>;
}

const FIELD = {
  both: { label: 'Email or mobile number', placeholder: 'name@example.com or +91 98765 43210' },
  email: { label: 'Email address', placeholder: 'name@example.com' },
  mobile: { label: 'Mobile number', placeholder: '+91 98765 43210' },
} as const;

/** Step 1 of recovery: the email address or mobile number of the account. */
export function ForgotPasswordForm({ methods, otpLength, onRequest }: ForgotPasswordFormProps) {
  const form = useForm<ForgotPasswordValues>({
    initialValues: { method: methods[0] ?? 'email', identifier: '' },
    validate: forgotPasswordValidation(methods),
    onSubmit: async (values) => {
      const identifier = values.identifier.trim();
      await onRequest({ method: inferRecoveryMethod(identifier, methods), identifier });
    },
  });
  const both = methods.length > 1;
  const typed = form.values.identifier.trim();
  const method = inferRecoveryMethod(typed, methods);
  const field = both ? FIELD.both : FIELD[method];
  const codeHint = `We'll send a ${String(otpLength)}-digit verification code to confirm it's you.`;
  const linkHint = "We'll email you a link to choose a new password.";
  const hint =
    both && typed === ''
      ? "We'll email you a reset link, or text a verification code to your mobile number."
      : method === 'email'
        ? linkHint
        : codeHint;
  const isEmail = method === 'email';

  return (
    <form
      noValidate
      aria-label="Forgot password"
      aria-busy={form.isSubmitting}
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
      <TextInput
        label={field.label}
        fieldSize="lg"
        type={!both && method === 'email' ? 'email' : 'text'}
        inputMode={!both && method === 'mobile' ? 'tel' : 'email'}
        autoComplete={!both && method === 'mobile' ? 'tel' : 'username'}
        autoCapitalize="none"
        spellCheck={false}
        placeholder={field.placeholder}
        maxLength={both || method === 'email' ? RECOVERY_LIMITS.email : RECOVERY_LIMITS.mobileInput}
        helperText={hint}
        required
        {...form.getInputProps('identifier')}
      />

      {form.submitError !== null && (
        <Alert status="error" title="Couldn't send the request">
          {describeRequestFailure(form.submitError)}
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
        {form.isSubmitting ? 'Sending…' : isEmail ? 'Send Reset Link' : 'Send Reset Code'}
      </Button>
    </form>
  );
}

import { Mail, Send, Smartphone } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type ForgotPasswordRequest, type PasswordRecoveryMethod } from '@/types/password-recovery';

import {
  describeRequestFailure,
  FORGOT_PASSWORD_VALIDATION,
  type ForgotPasswordValues,
  METHOD_LABELS,
  RECOVERY_LIMITS,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

export interface ForgotPasswordFormProps {
  /** Configured recovery methods; a choice is shown only when there is more than one. */
  methods: readonly PasswordRecoveryMethod[];
  /** Resolves once the request is accepted; rejects with an ApiError otherwise. */
  onRequest: (request: ForgotPasswordRequest) => Promise<unknown>;
}

const METHOD_HINTS: Readonly<Record<PasswordRecoveryMethod, string>> = {
  email: "We'll email you a link to choose a new password.",
  mobile: "We'll text you a code to enter on the next screen.",
};

/** Step 1 of recovery: which method, and the email address or mobile number of the account. */
export function ForgotPasswordForm({ methods, onRequest }: ForgotPasswordFormProps) {
  const form = useForm<ForgotPasswordValues>({
    initialValues: { method: methods[0] ?? 'email', identifier: '' },
    validate: FORGOT_PASSWORD_VALIDATION,
    onSubmit: async (values) => {
      await onRequest({ method: values.method, identifier: values.identifier.trim() });
    },
  });
  const method = form.values.method;
  const isEmail = method === 'email';

  return (
    <form
      noValidate
      aria-label="Forgot password"
      aria-busy={form.isSubmitting}
      className={styles.form}
      onSubmit={(event) => void form.handleSubmit(event)}
    >
      {methods.length > 1 && (
        <RadioGroup
          legend="How do you want to reset your password?"
          name="method"
          options={methods.map((value) => ({ value, label: METHOD_LABELS[value] }))}
          value={method}
          onChange={(value) => {
            const next = methods.find((candidate) => candidate === value);
            // One update: the other kind of identifier never carries over, nor do its errors.
            if (next) form.reset({ method: next, identifier: '' });
          }}
          helperText={METHOD_HINTS[method]}
        />
      )}
      {methods.length === 1 && <p className={styles.muted}>{METHOD_HINTS[method]}</p>}

      <TextInput
        key={method}
        label={isEmail ? 'Email address' : 'Mobile number'}
        type={isEmail ? 'email' : 'tel'}
        inputMode={isEmail ? 'email' : 'tel'}
        autoComplete={isEmail ? 'email' : 'tel'}
        autoCapitalize="none"
        spellCheck={false}
        placeholder={isEmail ? 'name@example.com' : '+91 98765 43210'}
        prefix={isEmail ? <Mail aria-hidden="true" /> : <Smartphone aria-hidden="true" />}
        maxLength={isEmail ? RECOVERY_LIMITS.email : RECOVERY_LIMITS.mobileInput}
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
        loading={form.isSubmitting}
        disabled={form.isSubmitting}
        leadingIcon={<Send aria-hidden="true" />}
      >
        {form.isSubmitting ? 'Sending…' : isEmail ? 'Send reset link' : 'Send code'}
      </Button>
    </form>
  );
}

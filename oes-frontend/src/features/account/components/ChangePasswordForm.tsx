import { useState } from 'react';
import { CheckCircle2, Circle, KeyRound, LockKeyhole } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { Checkbox } from '@/components/inputs/Checkbox';
import { TextInput } from '@/components/inputs/TextInput';
import { useForm } from '@/hooks/use-form';
import { type ChangePasswordRequest, type ChangePasswordResult } from '@/types/password-recovery';
import { cn } from '@/utils/class-names';
import { passwordRequirements, SERVER_ONLY_PASSWORD_RULES } from '@/utils/password-rules';

import {
  changePasswordFailureMessage,
  changePasswordFieldErrors,
  changePasswordValidation,
  type ChangePasswordValues,
  EMPTY_CHANGE_PASSWORD,
} from '../account-model';

import styles from '../Account.module.css';

export interface ChangePasswordFormProps {
  policy: { minLength: number; maxLength: number };
  onChange: (request: ChangePasswordRequest) => Promise<ChangePasswordResult>;
}

/**
 * R5 password change for every signed-in role. Values live only in React state and are
 * cleared after success; they are never stored or logged. If the backend's policy ends this
 * session too, the app signs out and the login page explains why (handled by the mutation).
 */
export function ChangePasswordForm({ policy, onChange }: ChangePasswordFormProps) {
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<ChangePasswordResult | null>(null);
  const form = useForm<ChangePasswordValues>({
    initialValues: EMPTY_CHANGE_PASSWORD,
    validate: changePasswordValidation(policy),
    onSubmit: async (values) => {
      setResult(null);
      try {
        const changed = await onChange({ ...values });
        form.reset(EMPTY_CHANGE_PASSWORD);
        setVisible(false);
        setResult(changed);
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(changePasswordFieldErrors(error))) {
          form.setFieldError(field as keyof ChangePasswordValues, message);
        }
        throw error;
      }
    },
  });
  const type = visible ? 'text' : 'password';
  const requirements = passwordRequirements(form.values.newPassword, policy);
  const fieldErrors = form.submitError === null ? {} : changePasswordFieldErrors(form.submitError);
  const showFormError = form.submitError !== null && Object.keys(fieldErrors).length === 0;

  return (
    <Card
      as="section"
      aria-labelledby="change-password-title"
      title={<span id="change-password-title">Change password</span>}
    >
      <form
        noValidate
        aria-labelledby="change-password-title"
        className={styles.form}
        onSubmit={(event) => {
          setResult(null);
          void form.handleSubmit(event);
        }}
      >
        <TextInput
          label="Current password"
          type={type}
          autoComplete="current-password"
          prefix={<LockKeyhole aria-hidden="true" />}
          maxLength={policy.maxLength}
          required
          {...form.getInputProps('currentPassword')}
        />
        <TextInput
          label="New password"
          type={type}
          autoComplete="new-password"
          prefix={<KeyRound aria-hidden="true" />}
          maxLength={policy.maxLength}
          required
          {...form.getInputProps('newPassword')}
        />
        <ul className={styles.requirements} aria-label="Password requirements">
          {requirements.map((requirement) => (
            <li
              key={requirement.id}
              className={cn(styles.requirement, requirement.met && styles.requirementMet)}
            >
              {requirement.met ? (
                <CheckCircle2 aria-hidden="true" />
              ) : (
                <Circle aria-hidden="true" />
              )}
              <span>
                {requirement.label}
                <span className="srOnly">{requirement.met ? ' (met)' : ' (not met yet)'}</span>
              </span>
            </li>
          ))}
          <li className={styles.requirement}>{SERVER_ONLY_PASSWORD_RULES}</li>
        </ul>
        <TextInput
          label="Confirm new password"
          type={type}
          autoComplete="new-password"
          prefix={<KeyRound aria-hidden="true" />}
          maxLength={policy.maxLength}
          required
          {...form.getInputProps('confirmPassword')}
        />
        <Checkbox
          label="Show passwords"
          checked={visible}
          onChange={(event) => {
            setVisible(event.target.checked);
          }}
        />
        {showFormError && (
          <Alert status="error" title="Password not changed">
            {changePasswordFailureMessage(form.submitError)}
          </Alert>
        )}
        {result && !result.signInRequired && (
          <Alert status="success" title="Password changed">
            You stay signed in on this device.
            {result.otherSessionsRevoked > 0
              ? ` You were signed out on ${String(result.otherSessionsRevoked)} other ${result.otherSessionsRevoked === 1 ? 'device' : 'devices'}.`
              : ' Any other devices were signed out.'}
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            loading={form.isSubmitting}
            leadingIcon={<KeyRound aria-hidden="true" />}
          >
            {form.isSubmitting ? 'Changing…' : 'Change password'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

import { useState } from 'react';
import { CheckCircle2, Circle, LockKeyhole } from 'lucide-react';

import { Checkbox } from '@/components/inputs/Checkbox';
import { TextInput } from '@/components/inputs/TextInput';
import { type useForm } from '@/hooks/use-form';
import { type RecoveryPolicy } from '@/types/password-recovery';

import {
  type NewPasswordValues,
  passwordRequirements,
  RECOVERY_MESSAGES,
  SERVER_ONLY_PASSWORD_RULES,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

export interface NewPasswordFieldsProps {
  form: ReturnType<typeof useForm<NewPasswordValues>>;
  policy: RecoveryPolicy['password'];
}

/**
 * New password, its confirmation, a reveal toggle and the configured requirements as a live
 * checklist. Nothing here is stored anywhere; values live only in React state.
 */
export function NewPasswordFields({ form, policy }: NewPasswordFieldsProps) {
  const [visible, setVisible] = useState(false);
  const type = visible ? 'text' : 'password';
  const password = form.getInputProps('newPassword');
  const requirements = passwordRequirements(form.values.newPassword, policy);

  return (
    <>
      <TextInput
        label="New password"
        type={type}
        autoComplete="new-password"
        prefix={<LockKeyhole aria-hidden="true" />}
        maxLength={policy.maxLength}
        helperText={`At least ${String(policy.minLength)} characters. See the requirements below.`}
        required
        {...password}
        onChange={(event) => {
          password.onChange(event);
          // Re-check a confirmation already typed against the changed password.
          if (form.touched.confirmPassword) {
            form.setFieldError(
              'confirmPassword',
              form.values.confirmPassword !== '' &&
                form.values.confirmPassword !== event.target.value
                ? RECOVERY_MESSAGES.confirmMismatch
                : undefined,
            );
          }
        }}
      />
      <div>
        <p className={styles.requirementsTitle}>Password requirements</p>
        <ul className={styles.requirements}>
          {requirements.map((requirement) => (
            <li
              key={requirement.id}
              className={`${styles.requirement} ${requirement.met ? styles.requirementMet : ''}`}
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
          <li className={styles.requirement}>
            <span>{SERVER_ONLY_PASSWORD_RULES}</span>
          </li>
        </ul>
      </div>
      <TextInput
        label="Confirm new password"
        type={type}
        autoComplete="new-password"
        prefix={<LockKeyhole aria-hidden="true" />}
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
    </>
  );
}

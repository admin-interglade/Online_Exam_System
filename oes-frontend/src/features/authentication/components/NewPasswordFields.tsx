import { CheckCircle2, Circle, Info } from 'lucide-react';

import { TextInput } from '@/components/inputs/TextInput';
import { type useForm } from '@/hooks/use-form';
import { type RecoveryPolicy } from '@/types/password-recovery';
import { cn } from '@/utils/class-names';

import {
  type NewPasswordValues,
  passwordRequirements,
  passwordStrength,
  RECOVERY_MESSAGES,
  SERVER_ONLY_PASSWORD_RULES,
} from '../password-recovery-model';

import styles from '../Authentication.module.css';

export interface NewPasswordFieldsProps {
  form: ReturnType<typeof useForm<NewPasswordValues>>;
  policy: RecoveryPolicy['password'];
}

const STRENGTH_TONE = {
  0: undefined,
  1: styles.strengthWeak,
  2: styles.strengthFair,
  3: styles.strengthStrong,
  4: styles.strengthStrong,
} as const;

/**
 * New password, its confirmation, a strength meter and the configured requirements as a live
 * checklist. Nothing here is stored anywhere; values live only in React state.
 */
export function NewPasswordFields({ form, policy }: NewPasswordFieldsProps) {
  const password = form.getInputProps('newPassword');
  const requirements = passwordRequirements(form.values.newPassword, policy);
  const strength = passwordStrength(form.values.newPassword, policy.minLength);

  return (
    <>
      <TextInput
        label="New password"
        type="password"
        fieldSize="lg"
        revealToggle="text"
        autoComplete="new-password"
        maxLength={policy.maxLength}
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
      <div className={cn(styles.strength, STRENGTH_TONE[strength.score])}>
        <div className={styles.strengthBar} aria-hidden="true">
          {[1, 2, 3, 4].map((segment) => (
            <span
              key={segment}
              className={cn(styles.strengthSegment, segment <= strength.score && styles.strengthOn)}
            />
          ))}
        </div>
        {strength.label && (
          <p className={styles.strengthLabel} aria-live="polite">
            Password strength: {strength.label}
          </p>
        )}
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
          <li className={styles.requirement}>
            <Info aria-hidden="true" />
            <span>{SERVER_ONLY_PASSWORD_RULES}</span>
          </li>
        </ul>
      </div>
      <TextInput
        label="Confirm new password"
        type="password"
        fieldSize="lg"
        revealToggle="text"
        autoComplete="new-password"
        maxLength={policy.maxLength}
        required
        {...form.getInputProps('confirmPassword')}
      />
    </>
  );
}

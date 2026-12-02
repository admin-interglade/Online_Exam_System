import { useState } from 'react';
import { LockKeyhole } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { Checkbox } from '@/components/inputs/Checkbox';
import { TextInput } from '@/components/inputs/TextInput';

import { REGISTRATION_MESSAGES } from '../registration-form-model';
import { type RegistrationSectionProps } from '../types';

import styles from '../Registration.module.css';

/** New password, its confirmation, and a reveal toggle. Nothing here is ever stored. */
export function PasswordSection({ form, options }: RegistrationSectionProps) {
  const [visible, setVisible] = useState(false);
  const { minLength, maxLength } = options.passwordPolicy;
  const password = form.getInputProps('password');
  const type = visible ? 'text' : 'password';

  return (
    <Fieldset legend="Password">
      <div className={styles.fields}>
        <TextInput
          label="Password"
          type={type}
          autoComplete="new-password"
          helperText={`At least ${minLength} characters. A short phrase is easy to remember.`}
          prefix={<LockKeyhole aria-hidden="true" />}
          maxLength={maxLength}
          required
          {...password}
          onChange={(event) => {
            password.onChange(event);
            // Re-check a confirmation the student already typed against the new password.
            if (form.touched.confirmPassword) {
              form.setFieldError(
                'confirmPassword',
                form.values.confirmPassword !== '' &&
                  form.values.confirmPassword !== event.target.value
                  ? REGISTRATION_MESSAGES.confirmMismatch
                  : undefined,
              );
            }
          }}
        />
        <TextInput
          label="Confirm password"
          type={type}
          autoComplete="new-password"
          prefix={<LockKeyhole aria-hidden="true" />}
          maxLength={maxLength}
          required
          {...form.getInputProps('confirmPassword')}
        />
        <div className={styles.full}>
          <Checkbox
            label="Show passwords"
            checked={visible}
            onChange={(event) => {
              setVisible(event.target.checked);
            }}
          />
        </div>
      </div>
    </Fieldset>
  );
}

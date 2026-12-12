import { Mail, UserRound } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { PhoneInput } from '@/components/inputs/PhoneInput';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';

import { REGISTRATION_LIMITS } from '../registration-form-model';
import { type RegistrationSectionProps } from '../types';

import styles from '../Registration.module.css';

/** Parent or guardian, and how to reach the family. */
export function ContactSection({ form }: Pick<RegistrationSectionProps, 'form'>) {
  return (
    <Fieldset legend="Parent or guardian and contact details">
      <div className={styles.fields}>
        <TextInput
          label="Parent or guardian name"
          autoComplete="off"
          prefix={<UserRound aria-hidden="true" />}
          maxLength={REGISTRATION_LIMITS.parentGuardianName}
          required
          className={styles.full}
          {...form.getInputProps('parentGuardianName')}
        />
        <TextInput
          label="Email address"
          type="email"
          inputMode="email"
          placeholder="name@example.com"
          autoComplete="email"
          helperText="Used to sign in."
          prefix={<Mail aria-hidden="true" />}
          maxLength={REGISTRATION_LIMITS.email}
          required
          {...form.getInputProps('email')}
        />
        <PhoneInput
          label="Mobile number"
          placeholder="98765 43210"
          autoComplete="tel-national"
          maxLength={REGISTRATION_LIMITS.mobile}
          helperText="Pick the country code, then enter the number."
          required
          {...form.getInputProps('mobile')}
        />
        <Textarea
          label="Address"
          rows={3}
          autoComplete="street-address"
          maxLength={REGISTRATION_LIMITS.address}
          required
          className={styles.full}
          {...form.getInputProps('address')}
        />
      </div>
    </Fieldset>
  );
}

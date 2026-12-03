import { AtSign, Phone, ShieldCheck, UserRound } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { TextInput } from '@/components/inputs/TextInput';
import { type InputBinding } from '@/hooks/use-form';

import { SCHOOL_LIMITS } from '../school-form-model';

import styles from '../Schools.module.css';

type AdminFieldName = 'adminName' | 'adminEmail' | 'adminMobile' | 'adminUsername';

export interface SchoolAdminFieldsProps {
  getInputProps: (name: AdminFieldName) => InputBinding;
  /** Shown so the admin can see which school the account will belong to. */
  schoolName: string;
  disabled?: boolean;
}

/**
 * The first School Admin's details. The role is fixed (School Admin) and the school comes from
 * the page, never from a field, so the account cannot be attached to another school by mistake.
 */
export function SchoolAdminFields({ getInputProps, schoolName, disabled }: SchoolAdminFieldsProps) {
  return (
    <Fieldset
      legend="First School Admin"
      helperText="They receive an email invitation to set their own password."
      disabled={disabled}
    >
      <p className={styles.inline}>
        <ShieldCheck aria-hidden="true" />
        <span>
          Role: <strong>School Admin</strong> · School:{' '}
          <strong>{schoolName.trim() === '' ? 'the school above' : schoolName.trim()}</strong>
        </span>
      </p>
      <div className={styles.fields}>
        <TextInput
          label="Full name"
          required
          maxLength={SCHOOL_LIMITS.adminName}
          autoComplete="off"
          prefix={<UserRound aria-hidden="true" />}
          {...getInputProps('adminName')}
        />
        <TextInput
          label="Email"
          type="email"
          required
          maxLength={SCHOOL_LIMITS.email}
          autoComplete="off"
          prefix={<AtSign aria-hidden="true" />}
          helperText="The invitation is sent here."
          {...getInputProps('adminEmail')}
        />
        <TextInput
          label="Mobile number"
          type="tel"
          required
          inputMode="tel"
          maxLength={SCHOOL_LIMITS.phone}
          autoComplete="off"
          prefix={<Phone aria-hidden="true" />}
          {...getInputProps('adminMobile')}
        />
        <TextInput
          label="Username (optional)"
          maxLength={SCHOOL_LIMITS.username}
          autoComplete="off"
          spellCheck={false}
          helperText="Lets them sign in with a name instead of their email."
          {...getInputProps('adminUsername')}
        />
      </div>
    </Fieldset>
  );
}

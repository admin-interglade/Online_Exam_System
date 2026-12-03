import { useMemo } from 'react';
import { AtSign, Phone } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { Select } from '@/components/inputs/Select';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { type SchoolOptions } from '@/types/schools';

import { type SchoolDetailsForm } from '../details-bindings';
import { SCHOOL_LIMITS } from '../school-form-model';
import { LogoUploadField } from './LogoUploadField';

import styles from '../Schools.module.css';

export interface SchoolDetailsFieldsProps {
  form: SchoolDetailsForm;
  options: SchoolOptions;
  onLogoUploadingChange: (uploading: boolean) => void;
  /** Edit mode: the saved school, to show its current logo. */
  savedLogo?: { schoolId: string; logoId: string | null };
  disabled?: boolean;
}

/** School details shared by onboarding and editing. Required fields are marked. */
export function SchoolDetailsFields({
  form,
  options,
  onLogoUploadingChange,
  savedLogo,
  disabled = false,
}: SchoolDetailsFieldsProps) {
  const boardOptions = useMemo(
    () => options.boards.map((board) => ({ value: board.code, label: board.name })),
    [options.boards],
  );
  const stateOptions = useMemo(
    () => options.states.map((state) => ({ value: state, label: state })),
    [options.states],
  );
  const gradeOptions = useMemo(
    () =>
      options.grades.map((grade) => ({ value: String(grade), label: `Grade ${String(grade)}` })),
    [options.grades],
  );
  const { board, state, grades, logoId: logo } = form;

  return (
    <>
      <Fieldset legend="School details" disabled={disabled}>
        <div className={styles.fields}>
          <TextInput
            label="School name"
            required
            maxLength={SCHOOL_LIMITS.name}
            autoComplete="organization"
            className={styles.full}
            {...form.getInputProps('name')}
          />
          <Select
            label="Board / affiliation"
            required
            options={boardOptions}
            placeholder="Choose a board"
            {...board}
          />
          <MultiSelect
            label="Grades offered"
            required
            options={gradeOptions}
            placeholder="Choose grades"
            helperText="Select every grade the school teaches."
            clearable
            value={grades.value}
            onChange={grades.onChange}
            onBlur={grades.onBlur}
            error={grades.error}
          />
          <Textarea
            label="Address"
            required
            rows={3}
            maxLength={SCHOOL_LIMITS.address}
            autoComplete="street-address"
            className={styles.full}
            {...form.getInputProps('address')}
          />
          <TextInput
            label="City"
            required
            maxLength={SCHOOL_LIMITS.city}
            autoComplete="address-level2"
            {...form.getInputProps('city')}
          />
          <Select
            label="State"
            required
            options={stateOptions}
            placeholder="Choose a state"
            searchable
            {...state}
          />
        </div>
      </Fieldset>

      <Fieldset legend="Contact" disabled={disabled}>
        <div className={styles.fields}>
          <TextInput
            label="Contact person"
            required
            maxLength={SCHOOL_LIMITS.contactPerson}
            autoComplete="name"
            className={styles.full}
            {...form.getInputProps('contactPerson')}
          />
          <TextInput
            label="Email"
            type="email"
            required
            maxLength={SCHOOL_LIMITS.email}
            autoComplete="email"
            prefix={<AtSign aria-hidden="true" />}
            {...form.getInputProps('email')}
          />
          <TextInput
            label="Phone"
            type="tel"
            required
            maxLength={SCHOOL_LIMITS.phone}
            autoComplete="tel"
            inputMode="tel"
            prefix={<Phone aria-hidden="true" />}
            helperText="7–15 digits; spaces, hyphens and a leading + are fine."
            {...form.getInputProps('phone')}
          />
        </div>
      </Fieldset>

      <LogoUploadField
        policy={options.logo}
        value={logo.value}
        onChange={logo.onChange}
        onUploadingChange={onLogoUploadingChange}
        saved={savedLogo}
        error={logo.error}
        disabled={disabled}
      />
    </>
  );
}

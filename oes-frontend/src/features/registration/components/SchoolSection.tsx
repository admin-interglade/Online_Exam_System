import { useMemo } from 'react';
import { School } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';

import { OTHER_SCHOOL, REGISTRATION_LIMITS, toSchoolOptions } from '../registration-form-model';
import { type RegistrationSectionProps } from '../types';

import styles from '../Registration.module.css';

/** School picked from the Portal Admin's list, or typed in when it is not listed. */
export function SchoolSection({ form, options }: RegistrationSectionProps) {
  const schoolOptions = useMemo(() => toSchoolOptions(options), [options]);
  const school = form.getFieldProps('schoolChoice');
  const isOther = school.value === OTHER_SCHOOL;

  return (
    <Fieldset legend="School">
      <div className={styles.fields}>
        <Select
          label="School"
          name="schoolChoice"
          options={schoolOptions}
          value={school.value}
          placeholder="Select your school"
          helperText={
            options.schools.length === 0
              ? 'No schools are listed yet. Choose "My school is not listed".'
              : 'Not in the list? Choose "My school is not listed".'
          }
          required
          error={school.error}
          className={styles.full}
          // A typed name is kept if the student switches back, but it is only sent (and only
          // validated) while "My school is not listed" is selected.
          onChange={school.onChange}
          onBlur={school.onBlur}
        />
        {isOther && (
          <TextInput
            label="School name"
            placeholder="Full name of your school"
            autoComplete="organization"
            prefix={<School aria-hidden="true" />}
            maxLength={REGISTRATION_LIMITS.schoolNameOther}
            required
            className={styles.full}
            {...form.getInputProps('schoolNameOther')}
          />
        )}
      </div>
    </Fieldset>
  );
}

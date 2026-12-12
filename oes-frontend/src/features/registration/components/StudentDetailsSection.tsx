import { useMemo } from 'react';
import { User } from 'lucide-react';

import { Fieldset } from '@/components/forms/Fieldset';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { formatDisplayDate, getDateFormatPattern, todayIso } from '@/utils/date';

import {
  ageOn,
  dateOfBirthBounds,
  type DateTextIssue,
  dateTextIssueMessage,
  REGISTRATION_LIMITS,
} from '../registration-form-model';
import { type RegistrationSectionProps } from '../types';

import styles from '../Registration.module.css';

export const DOB_FIELD = 'dateOfBirth';

export interface StudentDetailsSectionProps extends RegistrationSectionProps {
  /** Problem with text typed in the date field that the picker could not commit. */
  dateIssue: DateTextIssue;
  onDateText: (text: string) => void;
}

/** Name, date of birth (with the age it implies), gender and grade. */
export function StudentDetailsSection({
  form,
  options,
  dateIssue,
  onDateText,
}: StudentDetailsSectionProps) {
  const today = useMemo(() => todayIso(), []);
  const dobBounds = useMemo(() => dateOfBirthBounds(options, today), [options, today]);
  // Ages are counted on the age cut-off date when one is set, else on today.
  const onCutoff = options.ageAsOf !== today;
  const ageDate = formatDisplayDate(options.ageAsOf);
  const genderOptions = useMemo(
    () => options.genders.map(({ value, label }) => ({ value, label })),
    [options.genders],
  );
  const gradeOptions = useMemo(
    () => options.grades.map(({ value, label }) => ({ value: String(value), label })),
    [options.grades],
  );

  const dob = form.getFieldProps('dateOfBirth');
  const gender = form.getFieldProps('gender');
  const grade = form.getFieldProps('grade');
  const dobError = dateTextIssueMessage(dateIssue, options.ageRange) ?? dob.error;
  const age = dob.value && !dobError ? ageOn(dob.value, options.ageAsOf) : null;

  return (
    <Fieldset legend="Student details">
      <div className={styles.fields}>
        <TextInput
          label="Full name"
          placeholder="As it should appear on certificates"
          autoComplete="name"
          prefix={<User aria-hidden="true" />}
          maxLength={REGISTRATION_LIMITS.name}
          required
          className={styles.full}
          {...form.getInputProps('name')}
        />
        <div>
          <DatePicker
            label="Date of birth"
            name={DOB_FIELD}
            value={dob.value}
            min={dobBounds.min}
            max={dobBounds.max}
            helperText={`Format: ${getDateFormatPattern()}. Students must be ${options.ageRange.min} to ${options.ageRange.max} years old${onCutoff ? ` on ${ageDate}` : ''}.`}
            required
            error={dobError}
            onChange={(value) => {
              // The picker only commits real, in-range dates, so the typed text is fine again.
              onDateText('');
              dob.onChange(value);
            }}
            onBlur={(event) => {
              onDateText(event.target.value);
              dob.onBlur();
            }}
          />
          {age !== null && (
            <p className={styles.age} aria-live="polite">
              {onCutoff ? `Age on ${ageDate}` : 'Age'}: {age} {age === 1 ? 'year' : 'years'}
            </p>
          )}
        </div>
        <Select
          label="Gender"
          name="gender"
          options={genderOptions}
          value={gender.value}
          placeholder="Select gender"
          required
          error={gender.error}
          onChange={gender.onChange}
          onBlur={gender.onBlur}
        />
        <Select
          label="Current grade"
          name="grade"
          options={gradeOptions}
          value={grade.value}
          placeholder="Select grade"
          required
          error={grade.error}
          onChange={grade.onChange}
          onBlur={grade.onBlur}
        />
      </div>
    </Fieldset>
  );
}

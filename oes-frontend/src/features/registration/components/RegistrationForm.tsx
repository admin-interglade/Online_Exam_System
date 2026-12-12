import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { UserPlus } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { useForm } from '@/hooks/use-form';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { type RegisterStudentRequest, type RegistrationOptions } from '@/types/registration';

import {
  buildRegistrationValidation,
  type DateTextIssue,
  dateTextIssueMessage,
  EMPTY_REGISTRATION_FORM,
  getDateTextIssue,
  registrationErrorMessage,
  type RegistrationField,
  type RegistrationFormValues,
  serverFieldErrors,
  toRegisterRequest,
} from '../registration-form-model';
import { ContactSection } from './ContactSection';
import { PasswordSection } from './PasswordSection';
import { SchoolSection } from './SchoolSection';
import { DOB_FIELD, StudentDetailsSection } from './StudentDetailsSection';

import styles from '../Registration.module.css';

export interface RegistrationFormProps {
  options: RegistrationOptions;
  /** Resolves once the backend has created the account; rejects with an ApiError otherwise. */
  onRegister: (request: RegisterStudentRequest) => Promise<unknown>;
  /** Called when the backend says the chosen school is no longer offered. */
  onSchoolListStale: () => void;
}

/**
 * Student registration form (OES-33). Validates input for fast feedback only: the backend
 * re-validates everything, computes the age and assigns the category.
 */
export function RegistrationForm({
  options,
  onRegister,
  onSchoolListStale,
}: RegistrationFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  // Typed date text the picker could not commit. A ref so submit-time validation sees it at once.
  const dateIssueRef = useRef<DateTextIssue>(null);
  const [dateIssue, setDateIssue] = useState<DateTextIssue>(null);
  const validate = useMemo(() => buildRegistrationValidation(options), [options]);

  const syncDateIssue = useCallback((text: string) => {
    const issue = getDateTextIssue(text, options);
    dateIssueRef.current = issue;
    setDateIssue(issue);
  }, [options]);

  const form = useForm<RegistrationFormValues>({
    initialValues: EMPTY_REGISTRATION_FORM,
    validate,
    validateForm: () => {
      const message = dateTextIssueMessage(dateIssueRef.current, options.ageRange);
      return message ? { dateOfBirth: message } : {};
    },
    onSubmit: async (values) => {
      const request = toRegisterRequest(values, options);
      if (!request) return;
      try {
        await onRegister(request);
      } catch (error: unknown) {
        showServerErrors(error);
        throw error;
      }
    },
  });

  function showServerErrors(error: unknown) {
    const errors = serverFieldErrors(error, options.ageRange);
    const fields = Object.keys(errors) as RegistrationField[];
    for (const field of fields) form.setFieldError(field, errors[field]);
    if (errors.schoolChoice) onSchoolListStale();
    const [first] = fields;
    if (first) {
      formRef.current?.querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)?.focus();
    }
  }

  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting);

  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Student registration"
      className={styles.form}
      onSubmit={(event) => {
        const input = event.currentTarget.elements.namedItem(DOB_FIELD);
        if (input instanceof HTMLInputElement) syncDateIssue(input.value);
        void form.handleSubmit(event);
      }}
    >
      <StudentDetailsSection
        form={form}
        options={options}
        dateIssue={dateIssue}
        onDateText={syncDateIssue}
      />
      <SchoolSection form={form} options={options} />
      <ContactSection form={form} />
      <PasswordSection form={form} options={options} />

      {form.submitError !== null && (
        <Alert status="error" title="Registration was not completed">
          {registrationErrorMessage(form.submitError)}
        </Alert>
      )}
      <div className={styles.submit}>
        <Button
          type="submit"
          size="lg"
          fullWidth
          loading={form.isSubmitting}
          leadingIcon={<UserPlus aria-hidden="true" />}
        >
          {form.isSubmitting ? 'Creating your account…' : 'Create account'}
        </Button>
        <p className={styles.note}>
          Fields marked <span aria-hidden="true">*</span>
          <span className="srOnly">with an asterisk</span> are required. Your account becomes active
          once the registration fee is paid. See our{' '}
          <Link to={ROUTES.PRIVACY_POLICY}>privacy policy</Link>.
        </p>
      </div>
      <UnsavedChangesDialog blocker={blocker} />
    </form>
  );
}

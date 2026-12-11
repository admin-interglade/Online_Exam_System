import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Mail, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Fieldset } from '@/components/forms/Fieldset';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { PhoneInput } from '@/components/inputs/PhoneInput';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  DOB_FIELD,
  StudentDetailsSection,
} from '@/features/registration/components/StudentDetailsSection';
import {
  type DateTextIssue,
  dateTextIssueMessage,
  EMPTY_REGISTRATION_FORM,
  getDateTextIssue,
  REGISTRATION_LIMITS,
  type RegistrationField,
  type RegistrationFormValues,
} from '@/features/registration/registration-form-model';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import {
  useSchoolStudent,
  useSchoolStudentOptions,
  useUpdateSchoolStudent,
} from '@/hooks/use-school-students-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolStudentDetail, type SchoolStudentOptions } from '@/types/school-students';

import { changesOf } from '../edit-model';
import { actionFailure } from '../labels';
import { SCHOOL_STUDENT_PATHS } from '../paths';
import {
  buildSchoolValidation,
  guardianContactErrors,
  type GuardianContacts,
  schoolServerFieldErrors,
  toRegistrationOptions,
} from '../register-model';

import styles from '../SchoolStudents.module.css';

const MIN_REASON = 3;

/** Correct a student's details. Only changed fields are sent, with a reason for the audit log. */
export function EditSchoolStudentPage() {
  const { studentId = '' } = useParams();
  const student = useSchoolStudent(studentId);
  const options = useSchoolStudentOptions();

  if (student.isPending || options.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (student.isError || options.isError) {
    const error = student.error ?? options.error;
    const kind = normalizeApiError(error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Edit student" />
        <ErrorState
          title={kind === 'notFound' ? 'Student not found' : 'The student could not be loaded'}
          onRetry={
            kind === 'notFound'
              ? undefined
              : () => {
                  void student.refetch();
                  void options.refetch();
                }
          }
        />
        <Link to={SCHOOL_STUDENT_PATHS.list}>Back to students</Link>
      </div>
    );
  }
  if (!student.data.allowedActions.includes('EDIT')) {
    return (
      <div className={styles.page}>
        <PageHeader title={`Edit ${student.data.name}`} />
        <Alert status="info" title="This student cannot be edited">
          Merged or deactivated accounts cannot be changed here.
        </Alert>
        <Link to={SCHOOL_STUDENT_PATHS.detail(student.data.id)}>Back to the student</Link>
      </div>
    );
  }
  return <EditForm student={student.data} options={options.data} />;
}

function valuesOf(student: SchoolStudentDetail): RegistrationFormValues {
  return {
    ...EMPTY_REGISTRATION_FORM,
    name: student.name,
    dateOfBirth: student.dateOfBirth,
    gender: student.gender,
    grade: String(student.grade),
    schoolChoice: student.school.id,
    parentGuardianName: student.parentGuardianName,
    email: student.email,
    mobile: student.mobile,
    address: student.address,
  };
}

function EditForm({
  student,
  options,
}: {
  student: SchoolStudentDetail;
  options: SchoolStudentOptions;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const update = useUpdateSchoolStudent(student.id);
  const formRef = useRef<HTMLFormElement>(null);
  const registrationOptions = useMemo(() => toRegistrationOptions(options), [options]);
  const validate = useMemo(() => buildSchoolValidation(options), [options]);
  const dateIssueRef = useRef<DateTextIssue>(null);
  const [dateIssue, setDateIssue] = useState<DateTextIssue>(null);
  const initialContacts = {
    guardianEmail: student.guardianEmail ?? '',
    guardianMobile: student.guardianMobile ?? '',
  };
  const [contacts, setContacts] = useState<GuardianContacts>(initialContacts);
  const [contactErrors, setContactErrors] = useState<
    Partial<Record<keyof GuardianContacts, string>>
  >({});
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [nothingChanged, setNothingChanged] = useState(false);

  const syncDateIssue = useCallback(
    (text: string) => {
      const issue = getDateTextIssue(text, options);
      dateIssueRef.current = issue;
      setDateIssue(issue);
    },
    [options],
  );

  const form = useForm<RegistrationFormValues>({
    initialValues: valuesOf(student),
    validate,
    validateForm: () => {
      const message = dateTextIssueMessage(dateIssueRef.current, options.ageRange);
      setContactErrors(guardianContactErrors(contacts));
      const short = reason.trim().length < MIN_REASON;
      setReasonError(short ? 'Explain why the details are being corrected.' : undefined);
      return message ? { dateOfBirth: message } : {};
    },
    onSubmit: async (values) => {
      setNothingChanged(false);
      if (Object.keys(guardianContactErrors(contacts)).length > 0) return;
      if (reason.trim().length < MIN_REASON) return;
      const changes = changesOf(student, values, contacts);
      if (Object.keys(changes).length === 0) {
        setNothingChanged(true);
        return;
      }
      try {
        const outcome = await update.mutateAsync({ ...changes, reason: reason.trim() });
        const notes = [
          outcome.categoryChanged ? 'The category was recalculated.' : '',
          outcome.activationResent ? 'A new activation link was sent.' : '',
        ].filter(Boolean);
        notify.success(`${outcome.student.name}’s details were saved. ${notes.join(' ')}`.trim());
        void navigate(SCHOOL_STUDENT_PATHS.detail(student.id), { state: returnState });
      } catch (error: unknown) {
        const { fields, guardian } = schoolServerFieldErrors(error, options);
        for (const field of Object.keys(fields) as RegistrationField[]) {
          form.setFieldError(field, fields[field]);
        }
        setContactErrors(guardian);
        throw error;
      }
    },
  });

  const dirty =
    form.isDirty ||
    reason !== '' ||
    contacts.guardianEmail !== initialContacts.guardianEmail ||
    contacts.guardianMobile !== initialContacts.guardianMobile;
  const blocker = useUnsavedChangesWarning(dirty && !form.isSubmitting && !update.isSuccess);

  const contactField = (field: keyof GuardianContacts) => ({
    name: field,
    value: contacts[field],
    error: contactErrors[field],
    onChange: (event: { target: { value: string } }) => {
      setContacts({ ...contacts, [field]: event.target.value });
    },
  });
  const locked = !student.contactEditable;
  const lockedHelp = 'Locked: the student has activated the account and signs in with it.';

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Edit ${student.name}`}
        description="Changing the date of birth or grade recalculates the category."
        breadcrumbs={
          <Link to={SCHOOL_STUDENT_PATHS.detail(student.id)} state={returnState}>
            Back to the student
          </Link>
        }
      />
      <form
        ref={formRef}
        noValidate
        aria-label="Edit student"
        className={styles.form}
        onSubmit={(event) => {
          const input = event.currentTarget.elements.namedItem(DOB_FIELD);
          if (input instanceof HTMLInputElement) syncDateIssue(input.value);
          void form.handleSubmit(event);
        }}
      >
        <StudentDetailsSection
          form={form}
          options={registrationOptions}
          dateIssue={dateIssue}
          onDateText={syncDateIssue}
        />
        <Fieldset legend="Parent or guardian and contact details">
          <div className={styles.fields}>
            <TextInput
              label="Parent or guardian name"
              maxLength={REGISTRATION_LIMITS.parentGuardianName}
              required
              className={styles.full}
              {...form.getInputProps('parentGuardianName')}
            />
            <TextInput
              label="Email address"
              type="email"
              prefix={<Mail aria-hidden="true" />}
              maxLength={REGISTRATION_LIMITS.email}
              required
              disabled={locked}
              helperText={
                locked ? lockedHelp : 'Changing it sends a new activation link to the new address.'
              }
              {...form.getInputProps('email')}
            />
            <PhoneInput
              label="Mobile number"
              maxLength={REGISTRATION_LIMITS.mobile}
              required
              disabled={locked}
              helperText={locked ? lockedHelp : undefined}
              {...form.getInputProps('mobile')}
            />
            <Textarea
              label="Address"
              rows={3}
              maxLength={REGISTRATION_LIMITS.address}
              required
              className={styles.full}
              {...form.getInputProps('address')}
            />
            <TextInput
              label="Guardian email address (optional)"
              type="email"
              maxLength={REGISTRATION_LIMITS.email}
              {...contactField('guardianEmail')}
            />
            <PhoneInput
              label="Guardian mobile number (optional)"
              maxLength={REGISTRATION_LIMITS.mobile}
              {...contactField('guardianMobile')}
            />
          </div>
        </Fieldset>
        <Textarea
          label="Reason for the change"
          name="reason"
          required
          rows={2}
          maxLength={500}
          value={reason}
          error={reasonError}
          helperText="Recorded in the audit history."
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        {nothingChanged && (
          <Alert status="info" title="Nothing to save">
            Change at least one detail before saving.
          </Alert>
        )}
        {form.submitError !== null && (
          <Alert status="error" title="The changes were not saved">
            {actionFailure(form.submitError)}
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="tertiary"
            onClick={() =>
              void navigate(SCHOOL_STUDENT_PATHS.detail(student.id), { state: returnState })
            }
          >
            Cancel
          </Button>
          <Button
            type="submit"
            loading={form.isSubmitting}
            leadingIcon={<Save aria-hidden="true" />}
          >
            Save changes
          </Button>
        </div>
        <UnsavedChangesDialog blocker={blocker} />
      </form>
    </div>
  );
}

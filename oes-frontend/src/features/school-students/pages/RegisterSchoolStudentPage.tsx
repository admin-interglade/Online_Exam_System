import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { CheckCircle2, Mail, School, UserPlus } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Fieldset } from '@/components/forms/Fieldset';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { PhoneInput } from '@/components/inputs/PhoneInput';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ContactSection } from '@/features/registration/components/ContactSection';
import {
  DOB_FIELD,
  StudentDetailsSection,
} from '@/features/registration/components/StudentDetailsSection';
import {
  type DateTextIssue,
  dateTextIssueMessage,
  getDateTextIssue,
  REGISTRATION_LIMITS,
  type RegistrationField,
  type RegistrationFormValues,
} from '@/features/registration/registration-form-model';
import { useForm } from '@/hooks/use-form';
import {
  useCategoryPreview,
  useRegisterSchoolStudent,
  useSchoolStudentOptions,
} from '@/hooks/use-school-students-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { type SchoolStudentDetail, type SchoolStudentOptions } from '@/types/school-students';

import { ActivationBadge, ConsentBadge } from '../components/StudentBadges';
import { categoryLabel, DELIVERY_LABELS } from '../labels';
import { SCHOOL_STUDENT_PATHS } from '../paths';
import {
  buildSchoolValidation,
  EMPTY_GUARDIAN_CONTACTS,
  guardianContactErrors,
  type GuardianContacts,
  initialValues,
  needsConsent,
  schoolRegistrationError,
  schoolServerFieldErrors,
  toRegistrationOptions,
  toSchoolRegisterRequest,
} from '../register-model';

import styles from '../SchoolStudents.module.css';

const newRequestId = () => crypto.randomUUID();

/** Register one student of the admin's school (ADR 0013). */
export function RegisterSchoolStudentPage() {
  const options = useSchoolStudentOptions();
  const [registered, setRegistered] = useState<SchoolStudentDetail | null>(null);
  // A new form (and a new idempotency key) for each student.
  const [formKey, setFormKey] = useState(0);

  const header = (
    <PageHeader
      title="Register a student"
      description="The student receives a link by email and SMS to set a password and activate the account."
      breadcrumbs={<Link to={SCHOOL_STUDENT_PATHS.list}>Back to students</Link>}
    />
  );

  if (options.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {header}
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (options.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="The registration form could not be loaded"
          message={
            options.error.kind === 'forbidden'
              ? 'Your account is not linked to an active school, so you cannot register students.'
              : undefined
          }
          onRetry={options.error.kind === 'forbidden' ? undefined : () => void options.refetch()}
          retrying={options.isFetching}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      {registered ? (
        <RegistrationSuccess
          student={registered}
          onAnother={() => {
            setRegistered(null);
            setFormKey((key) => key + 1);
          }}
        />
      ) : (
        <SchoolRegistrationForm key={formKey} options={options.data} onRegistered={setRegistered} />
      )}
    </div>
  );
}

export function SchoolRegistrationForm({
  options,
  onRegistered,
}: {
  options: SchoolStudentOptions;
  onRegistered: (student: SchoolStudentDetail) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [requestId] = useState(newRequestId);
  const register = useRegisterSchoolStudent();
  const registrationOptions = useMemo(() => toRegistrationOptions(options), [options]);
  const validate = useMemo(() => buildSchoolValidation(options), [options]);
  const dateIssueRef = useRef<DateTextIssue>(null);
  const [dateIssue, setDateIssue] = useState<DateTextIssue>(null);
  const [contacts, setContacts] = useState<GuardianContacts>(EMPTY_GUARDIAN_CONTACTS);
  const [contactErrors, setContactErrors] = useState<
    Partial<Record<keyof GuardianContacts, string>>
  >({});

  const syncDateIssue = useCallback(
    (text: string) => {
      const issue = getDateTextIssue(text, options);
      dateIssueRef.current = issue;
      setDateIssue(issue);
    },
    [options],
  );

  const form = useForm<RegistrationFormValues>({
    initialValues: initialValues(options),
    validate,
    validateForm: () => {
      const errors: Partial<Record<RegistrationField, string>> = {};
      const message = dateTextIssueMessage(dateIssueRef.current, options.ageRange);
      if (message) errors.dateOfBirth = message;
      const guardian = guardianContactErrors(contacts);
      setContactErrors(guardian);
      return errors;
    },
    onSubmit: async (values) => {
      // A wrong guardian contact is shown on its field; nothing is sent.
      if (Object.keys(guardianContactErrors(contacts)).length > 0) return;
      const request = toSchoolRegisterRequest(values, contacts, options, requestId);
      if (!request) return;
      try {
        const outcome = await register.mutateAsync(request);
        onRegistered(outcome.student);
      } catch (error: unknown) {
        const { fields, guardian } = schoolServerFieldErrors(error, options);
        for (const field of Object.keys(fields) as RegistrationField[]) {
          form.setFieldError(field, fields[field]);
        }
        setContactErrors(guardian);
        const [first] = [...Object.keys(fields), ...Object.keys(guardian)];
        if (first) {
          formRef.current?.querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)?.focus();
        }
        throw error;
      }
    },
  });

  const blocker = useUnsavedChangesWarning(
    (form.isDirty || contacts !== EMPTY_GUARDIAN_CONTACTS) &&
      !form.isSubmitting &&
      !register.isSuccess,
  );

  const grade = form.values.grade === null ? null : Number(form.values.grade);
  const dob = form.values.dateOfBirth;
  // The backend reports an age outside the allowed range itself (`ageIssue`).
  const dobOk = dob !== null && dateIssue === null;
  const preview = useCategoryPreview(dobOk ? dob : null, grade);

  const contactField = (field: keyof GuardianContacts) => ({
    name: field,
    value: contacts[field],
    error: contactErrors[field],
    onChange: (event: { target: { value: string } }) => {
      setContacts({ ...contacts, [field]: event.target.value });
    },
    onBlur: () => {
      setContactErrors({ ...contactErrors, [field]: guardianContactErrors(contacts)[field] });
    },
  });

  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Register a student"
      className={styles.form}
      onSubmit={(event) => {
        const input = event.currentTarget.elements.namedItem(DOB_FIELD);
        if (input instanceof HTMLInputElement) syncDateIssue(input.value);
        void form.handleSubmit(event);
      }}
    >
      <Fieldset legend="School">
        <TextInput
          label="School"
          value={
            options.school.code
              ? `${options.school.name} (${options.school.code})`
              : options.school.name
          }
          readOnly
          prefix={<School aria-hidden="true" />}
          helperText="Students you register always belong to your school."
        />
      </Fieldset>

      <StudentDetailsSection
        form={form}
        options={registrationOptions}
        dateIssue={dateIssue}
        onDateText={syncDateIssue}
      />

      <Card as="section" aria-label="Category" title="Category">
        {preview.data ? (
          <div className={styles.stack} aria-live="polite">
            {preview.data.ageIssue ? (
              <span>{preview.data.ageIssue}</span>
            ) : (
              <span>
                Category: <strong>{categoryLabel(preview.data.category)}</strong>
              </span>
            )}
            {preview.data.category?.status === 'PENDING_REVIEW' && (
              <span className={styles.muted}>
                The student can still be registered; a Portal Admin assigns the category.
              </span>
            )}
          </div>
        ) : (
          <span className={styles.muted}>
            {preview.isFetching
              ? 'Working out the category…'
              : preview.isError
                ? 'The category could not be worked out now. It is assigned when you register.'
                : 'Enter the date of birth and grade to see the category. It is assigned automatically.'}
          </span>
        )}
      </Card>

      <ContactSection form={form} />

      <Fieldset legend="Guardian contact (optional)">
        <div className={styles.fields}>
          <TextInput
            label="Guardian email address"
            type="email"
            inputMode="email"
            maxLength={REGISTRATION_LIMITS.email}
            prefix={<Mail aria-hidden="true" />}
            {...contactField('guardianEmail')}
          />
          <PhoneInput
            label="Guardian mobile number"
            maxLength={REGISTRATION_LIMITS.mobile}
            {...contactField('guardianMobile')}
          />
        </div>
      </Fieldset>

      {needsConsent(dob, options) && (
        <Alert status="info" title="Guardian consent needed">
          This student is under {options.consent.requiredBelowAge}. A parent or guardian gives
          consent when the student first signs in; until then the consent shows as pending.
        </Alert>
      )}

      {form.submitError !== null && (
        <Alert status="error" title="The student was not registered">
          {schoolRegistrationError(form.submitError)}
        </Alert>
      )}
      <div className={styles.actions}>
        <Button
          type="submit"
          size="lg"
          loading={form.isSubmitting}
          leadingIcon={<UserPlus aria-hidden="true" />}
        >
          {form.isSubmitting ? 'Registering…' : 'Register student'}
        </Button>
      </div>
      <p className={styles.muted}>
        Fields marked <span aria-hidden="true">*</span>
        <span className="srOnly">with an asterisk</span> are required. The activation link is valid
        for {options.activation.linkValidHours} hours.
      </p>
      <UnsavedChangesDialog blocker={blocker} />
    </form>
  );
}

function RegistrationSuccess({
  student,
  onAnother,
}: {
  student: SchoolStudentDetail;
  onAnother: () => void;
}) {
  const navigate = useNavigate();
  const delivery = student.activationDetails;
  return (
    <Card as="section" aria-label="Student registered">
      <div className={styles.stack} role="status">
        <h2 className={styles.inline}>
          <CheckCircle2 aria-hidden="true" /> {student.name} is registered
        </h2>
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Category</dt>
            <dd>{categoryLabel(student.category)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Activation</dt>
            <dd>
              <ActivationBadge status={student.activation} />
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Activation email</dt>
            <dd>{delivery.email ? DELIVERY_LABELS[delivery.email] : '—'}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Activation SMS</dt>
            <dd>{delivery.sms ? DELIVERY_LABELS[delivery.sms] : '—'}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Guardian consent</dt>
            <dd>
              <ConsentBadge status={student.consent} />
            </dd>
          </div>
        </dl>
        {(delivery.email === 'FAILED' || delivery.sms === 'FAILED') && (
          <Alert status="warning" title="A message could not be sent">
            Check the contact details on the student’s page and resend the activation link.
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="secondary"
            onClick={() => void navigate(SCHOOL_STUDENT_PATHS.detail(student.id))}
          >
            View student
          </Button>
          <Button leadingIcon={<UserPlus aria-hidden="true" />} onClick={onAnother}>
            Register another student
          </Button>
        </div>
      </div>
    </Card>
  );
}

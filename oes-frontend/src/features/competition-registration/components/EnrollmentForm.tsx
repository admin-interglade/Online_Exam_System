import { type SyntheticEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Hash,
  Mail,
  Map as MapIcon,
  MapPin,
  Phone,
  UserRound,
} from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Fieldset } from '@/components/forms/Fieldset';
import { TextInput } from '@/components/inputs/TextInput';
import { REGISTRATION_LIMITS } from '@/features/registration/registration-form-model';
import { STUDENT_PROFILE_PATH } from '@/features/student-profile/routes';
import { useForm } from '@/hooks/use-form';
import { type CompetitionRegistrationRequest } from '@/types/competition-registration';
import { type StudentProfile } from '@/types/student-profile';
import { formatDisplayDate } from '@/utils/date';

import {
  ENROLLMENT_FIELDS,
  ENROLLMENT_LIMITS,
  ENROLLMENT_STEPS,
  ENROLLMENT_VALIDATION,
  enrollmentErrorMessage,
  type EnrollmentField,
  enrollmentFieldErrors,
  type EnrollmentFormValues,
  initialEnrollmentValues,
  stepOfField,
  toEnrollmentRequest,
} from '../enrollment-form-model';

import styles from '../CompetitionRegistration.module.css';

export interface EnrollmentFormProps {
  profile: StudentProfile;
  /** Resolves once the backend has created the registration; rejects with an ApiError. */
  onRegister: (request: CompetitionRegistrationRequest) => Promise<unknown>;
  /** Where "Continue to payment" leads when the student is already registered. */
  paymentPath: string;
}

const LAST_STEP = ENROLLMENT_STEPS.length - 1;

/**
 * Competition registration in three steps: student details (from the profile, plus the
 * guardian), contact details, address. One form backs all steps, so values survive Back/Next.
 */
export function EnrollmentForm({ profile, onRegister, paymentPath }: EnrollmentFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  // What to focus once the step on screen has rendered: a field name, or the step heading.
  const focusTarget = useRef<EnrollmentField | 'heading' | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);

  const show = useCallback((nextStep: number, target: EnrollmentField | 'heading') => {
    setStep(nextStep);
    focusTarget.current = target;
    setFocusRequest((count) => count + 1);
  }, []);

  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    if (target === 'heading') headingRef.current?.focus();
    else formRef.current?.querySelector<HTMLElement>(`[name="${CSS.escape(target)}"]`)?.focus();
  }, [focusRequest]);

  const form = useForm<EnrollmentFormValues>({
    initialValues: initialEnrollmentValues(profile),
    validate: ENROLLMENT_VALIDATION,
    onSubmit: async (values) => {
      try {
        await onRegister(toEnrollmentRequest(values));
      } catch (error: unknown) {
        const errors = enrollmentFieldErrors(error);
        for (const field of ENROLLMENT_FIELDS) {
          if (errors[field]) form.setFieldError(field, errors[field]);
        }
        const first = ENROLLMENT_FIELDS.find((field) => errors[field]);
        if (first) show(stepOfField(first), first);
        throw error;
      }
    },
  });

  function onSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < LAST_STEP) {
      const [invalid] = form.validateFields(ENROLLMENT_STEPS[step]?.fields ?? []);
      if (invalid) show(step, invalid);
      else show(step + 1, 'heading');
      return;
    }
    const [invalid] = form.validateFields(ENROLLMENT_FIELDS);
    if (invalid) {
      show(stepOfField(invalid), invalid);
      return;
    }
    void form.handleSubmit(event);
  }

  const current = ENROLLMENT_STEPS[step] ?? ENROLLMENT_STEPS[0];
  const isLast = step === LAST_STEP;
  const failure = form.submitError === null ? null : enrollmentErrorMessage(form.submitError);
  const { personal } = profile;
  const facts = [
    { label: 'Student name', value: personal.name },
    {
      label: 'Date of birth',
      value: personal.dateOfBirth ? formatDisplayDate(personal.dateOfBirth) : null,
    },
    { label: 'Grade', value: personal.grade?.label ?? null },
    { label: 'School', value: personal.school?.name ?? null },
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value));

  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Competition registration"
      className={styles.form}
      onSubmit={onSubmit}
    >
      <div className={styles.stepHeader}>
        <span className={styles.stepNumber} aria-hidden="true">
          {step + 1}
        </span>
        <h2 ref={headingRef} tabIndex={-1} className={styles.stepTitle}>
          {current.title}
        </h2>
        <span className={styles.stepCount}>
          Step {step + 1} of {ENROLLMENT_STEPS.length}
        </span>
      </div>
      <progress
        className={styles.stepProgress}
        max={ENROLLMENT_STEPS.length}
        value={step + 1}
        aria-label={`Step ${String(step + 1)} of ${String(ENROLLMENT_STEPS.length)}: ${current.title}`}
      />

      {current.id === 'student' && (
        <>
          <dl className={styles.facts}>
            {facts.map((fact) => (
              <div key={fact.label} className={styles.fact}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
          <p className={styles.note}>
            These come from your profile and are locked after sign-up. If something is wrong,{' '}
            <Link to={STUDENT_PROFILE_PATH}>review your profile</Link> or{' '}
            <Link to={ROUTES.CONTACT}>contact support</Link> before registering.
          </p>
          <Fieldset legend="Parent or guardian" hideLegend>
            <TextInput
              label="Parent or guardian name"
              autoComplete="off"
              prefix={<UserRound aria-hidden="true" />}
              maxLength={REGISTRATION_LIMITS.parentGuardianName}
              required
              {...form.getInputProps('parentGuardianName')}
            />
          </Fieldset>
        </>
      )}

      {current.id === 'contact' && (
        <Fieldset legend="Contact details" hideLegend>
          <div className={styles.stack}>
            <TextInput
              label="Email address"
              type="email"
              inputMode="email"
              autoComplete="email"
              helperText="Your registration confirmation and exam access details are sent here."
              prefix={<Mail aria-hidden="true" />}
              maxLength={REGISTRATION_LIMITS.email}
              required
              {...form.getInputProps('email')}
            />
            <TextInput
              label="Mobile number"
              type="tel"
              inputMode="tel"
              placeholder="+91 98765 43210"
              autoComplete="tel"
              prefix={<Phone aria-hidden="true" />}
              maxLength={REGISTRATION_LIMITS.mobile}
              required
              {...form.getInputProps('mobile')}
            />
          </div>
        </Fieldset>
      )}

      {current.id === 'address' && (
        <Fieldset legend="Address and location" hideLegend>
          <div className={styles.stack}>
            <TextInput
              label="Street address"
              placeholder="House number, street and area"
              autoComplete="street-address"
              prefix={<MapPin aria-hidden="true" />}
              maxLength={ENROLLMENT_LIMITS.addressLine}
              required
              {...form.getInputProps('addressLine')}
            />
            <TextInput
              label="City"
              autoComplete="address-level2"
              prefix={<Building2 aria-hidden="true" />}
              maxLength={ENROLLMENT_LIMITS.city}
              required
              {...form.getInputProps('city')}
            />
            <TextInput
              label="State / Region"
              autoComplete="address-level1"
              prefix={<MapIcon aria-hidden="true" />}
              maxLength={ENROLLMENT_LIMITS.region}
              required
              {...form.getInputProps('region')}
            />
            <TextInput
              label="PIN"
              autoComplete="postal-code"
              placeholder="411001"
              prefix={<Hash aria-hidden="true" />}
              maxLength={ENROLLMENT_LIMITS.postalCode}
              required
              {...form.getInputProps('postalCode')}
            />
          </div>
        </Fieldset>
      )}

      {failure && (
        <Alert status={failure.alreadyRegistered ? 'info' : 'error'} title={failure.title}>
          {failure.body}
          {failure.alreadyRegistered && (
            <>
              {' '}
              <Link to={paymentPath}>Continue to payment</Link>
            </>
          )}
        </Alert>
      )}

      <div className={styles.stepActions}>
        {step > 0 && (
          <Button
            variant="secondary"
            size="lg"
            className={styles.pillButton}
            disabled={form.isSubmitting}
            leadingIcon={<ArrowLeft aria-hidden="true" />}
            onClick={() => show(step - 1, 'heading')}
          >
            Back
          </Button>
        )}
        <Button
          type="submit"
          size="lg"
          className={styles.pillButton}
          loading={form.isSubmitting}
          trailingIcon={<ArrowRight aria-hidden="true" />}
        >
          {isLast ? (form.isSubmitting ? 'Registering…' : 'Continue to Payment') : 'Next'}
        </Button>
      </div>
      <p className={styles.note}>
        Fields marked <span aria-hidden="true">*</span>
        <span className="srOnly">with an asterisk</span> are required. Your place is confirmed once
        the registration fee is paid.
      </p>
    </form>
  );
}

import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Plus, RefreshCw, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Fieldset } from '@/components/forms/Fieldset';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { Checkbox } from '@/components/inputs/Checkbox';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useForm } from '@/hooks/use-form';
import {
  useCreateSchool,
  useCreateSchoolAdmin,
  useResendInvitation,
  useSchoolOptions,
} from '@/hooks/use-school-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { type School, type SchoolAdmin, type SchoolOptions } from '@/types/schools';

import { OnboardingProgress, type OnboardingStep } from '../components/OnboardingProgress';
import { SchoolAdminFields } from '../components/SchoolAdminFields';
import { SchoolCodeField } from '../components/SchoolCodeField';
import { SchoolDetailsFields } from '../components/SchoolDetailsFields';
import { bindDetails } from '../details-bindings';
import { SCHOOL_PATHS } from '../paths';
import {
  adminServerErrors,
  EMPTY_ONBOARDING,
  onboardingValidation,
  type OnboardingValues,
  saveFailureMessage,
  schoolServerErrors,
  toAdminRequest,
  toCreateRequest,
} from '../school-form-model';

import styles from '../Schools.module.css';

const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DEACTIVATED', label: 'Deactivated' },
] as const;

/** Onboard a school: details, code, logo, grades and (optionally) its first School Admin. */
export function CreateSchoolPage() {
  const options = useSchoolOptions();
  const [round, setRound] = useState(0);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Onboard a school"
        description="Create the school, then invite its first School Admin. Fields marked * are required."
        actions={
          <Link to={SCHOOL_PATHS.list} className={styles.muted}>
            Back to schools
          </Link>
        }
      />
      {options.isPending ? (
        <Card aria-busy="true" aria-label="Loading the form">
          <Skeleton height="var(--size-control-lg)" />
        </Card>
      ) : options.isError ? (
        <ErrorState
          title="The form could not be loaded"
          message="The lists of boards, states and grades are needed to onboard a school."
          onRetry={() => void options.refetch()}
          retrying={options.isFetching}
        />
      ) : (
        <OnboardingForm
          key={round}
          options={options.data}
          onStartOver={() => {
            setRound((value) => value + 1);
          }}
        />
      )}
    </div>
  );
}

interface OnboardingFormProps {
  options: SchoolOptions;
  onStartOver: () => void;
}

function OnboardingForm({ options, onStartOver }: OnboardingFormProps) {
  // One id per form: a retried or double-sent create returns the same school.
  const [requestId] = useState(() => crypto.randomUUID());
  const [school, setSchool] = useState<School | null>(null);
  const [admin, setAdmin] = useState<SchoolAdmin | null>(null);
  const [schoolFailure, setSchoolFailure] = useState<string | null>(null);
  const [adminFailure, setAdminFailure] = useState<string | null>(null);
  const [inviteFailure, setInviteFailure] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const createSchool = useCreateSchool();
  const createAdmin = useCreateSchoolAdmin();
  const resend = useResendInvitation();
  const validate = useMemo(() => onboardingValidation(options), [options]);
  const codePattern = useMemo(() => new RegExp(options.code.pattern), [options.code.pattern]);

  const form = useForm<OnboardingValues>({
    initialValues: EMPTY_ONBOARDING,
    validate,
    onSubmit: async (values) => {
      let saved = school;
      if (!saved) {
        setSchoolFailure(null);
        try {
          saved = await createSchool.mutateAsync(toCreateRequest(values, requestId));
          setSchool(saved);
        } catch (error: unknown) {
          for (const [field, message] of Object.entries(schoolServerErrors(error))) {
            form.setFieldError(field as keyof OnboardingValues, message);
          }
          setSchoolFailure(saveFailureMessage(error, 'school'));
          throw error;
        }
      }
      if (values.inviteAdmin && !admin) {
        setAdminFailure(null);
        try {
          const result = await createAdmin.mutateAsync({
            schoolId: saved.id,
            request: toAdminRequest(values),
          });
          setAdmin(result.admin);
        } catch (error: unknown) {
          for (const [field, message] of Object.entries(adminServerErrors(error))) {
            form.setFieldError(field as keyof OnboardingValues, message);
          }
          setAdminFailure(saveFailureMessage(error, 'School Admin'));
          throw error;
        }
      }
    },
  });

  const blocker = useUnsavedChangesWarning(form.isDirty && school === null && !form.isSubmitting);
  const { values } = form;
  const invitation = admin?.invitation ?? null;
  const adminWanted = values.inviteAdmin;
  const finished =
    school !== null && (!adminWanted || (admin !== null && invitation?.status !== 'FAILED'));

  const retryInvitation = async () => {
    if (!school || !admin) return;
    setInviteFailure(null);
    try {
      setAdmin(await resend.mutateAsync({ schoolId: school.id, userId: admin.id }));
    } catch (error: unknown) {
      setInviteFailure(saveFailureMessage(error, 'invitation'));
    }
  };

  const started = school !== null || schoolFailure !== null;
  const steps: OnboardingStep[] = [
    {
      id: 'school',
      title: 'Create the school',
      status: school
        ? 'done'
        : form.isSubmitting
          ? 'running'
          : schoolFailure
            ? 'failed'
            : 'pending',
      detail: school ? `Saved with code ${school.code}.` : (schoolFailure ?? undefined),
    },
    {
      id: 'admin',
      title: 'Create the School Admin account',
      status: !adminWanted
        ? 'skipped'
        : admin
          ? 'done'
          : adminFailure
            ? 'failed'
            : school && form.isSubmitting
              ? 'running'
              : 'pending',
      detail: !adminWanted
        ? 'You can add a School Admin later from the school page.'
        : admin
          ? `${admin.email} is the School Admin of ${school?.name ?? 'this school'}.`
          : (adminFailure ?? undefined),
    },
    {
      id: 'invitation',
      title: 'Send the invitation',
      status: !adminWanted
        ? 'skipped'
        : !invitation
          ? 'pending'
          : invitation.status === 'FAILED'
            ? 'failed'
            : invitation.status === 'PENDING'
              ? 'pending'
              : 'done',
      detail: !invitation
        ? undefined
        : invitation.status === 'FAILED'
          ? (inviteFailure ??
            'The email could not be sent. The account is kept; send the invitation again.')
          : invitation.status === 'SENT'
            ? `Emailed to ${admin?.email ?? ''}. The link expires ${new Date(invitation.expiresAt).toLocaleString('en-IN')}.`
            : undefined,
      action:
        invitation && invitation.status === 'FAILED' ? (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<RefreshCw aria-hidden="true" />}
            loading={resend.isPending}
            onClick={() => void retryInvitation()}
          >
            Send invitation again
          </Button>
        ) : undefined,
    },
  ];

  return (
    <>
      <form
        noValidate
        aria-label="Onboard a school"
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        {school && (
          <Alert status="info" title="School saved">
            The school details are saved and locked here. Change them later from the school&apos;s
            edit page.
          </Alert>
        )}
        <Card>
          <div className={styles.form}>
            <SchoolDetailsFields
              form={bindDetails(form)}
              options={options}
              disabled={school !== null}
              onLogoUploadingChange={setLogoUploading}
            />
            <SchoolCodeField
              source={values.codeSource}
              code={values.code}
              onSourceChange={(source) => {
                form.setFieldValue('codeSource', source);
              }}
              onCodeChange={(code) => {
                form.setFieldValue('code', code);
              }}
              onBlur={() => {
                form.getInputProps('code').onBlur();
              }}
              error={form.getInputProps('code').error}
              pattern={codePattern}
              maxLength={options.code.maxLength}
              disabled={school !== null}
            />
            <Fieldset legend="Status" disabled={school !== null}>
              <RadioGroup
                legend="School status"
                orientation="horizontal"
                options={STATUS_OPTIONS}
                helperText="A deactivated school is hidden from student registration, and its School Admins cannot sign in."
                {...form.getFieldProps('status')}
                onChange={(status) => {
                  form.setFieldValue('status', status as OnboardingValues['status']);
                }}
              />
            </Fieldset>
          </div>
        </Card>

        <Card>
          <div className={styles.form}>
            <Checkbox
              label="Invite the first School Admin now"
              description="Uncheck to add the School Admin later from the school page."
              checked={values.inviteAdmin}
              disabled={admin !== null}
              onChange={(event) => {
                form.setFieldValue('inviteAdmin', event.target.checked);
              }}
            />
            {values.inviteAdmin && (
              <SchoolAdminFields
                getInputProps={form.getInputProps}
                schoolName={values.name}
                disabled={admin !== null}
              />
            )}
          </div>
        </Card>

        {started && <OnboardingProgress steps={steps} />}

        {finished ? (
          <Alert
            status="success"
            title="School onboarded"
            action={
              <div className={styles.inline}>
                <Link to={SCHOOL_PATHS.detail(school.id)}>View school</Link>
                <Button
                  variant="link"
                  leadingIcon={<Plus aria-hidden="true" />}
                  onClick={onStartOver}
                >
                  Onboard another school
                </Button>
              </div>
            }
          >
            {school.name} ({school.code}) is ready
            {admin ? ` and ${admin.email} has been invited.` : '.'}
          </Alert>
        ) : (
          school !== null &&
          (adminFailure !== null || invitation?.status === 'FAILED') && (
            <Alert status="warning" title="The school was created, but onboarding needs attention">
              {adminFailure !== null
                ? 'The School Admin account was not created. Correct the details and try again.'
                : 'The invitation email was not sent. Send it again above.'}
            </Alert>
          )
        )}

        {!finished && !(admin !== null && invitation?.status === 'FAILED') && (
          <div className={styles.actions}>
            <Button
              type="submit"
              size="lg"
              loading={form.isSubmitting}
              disabled={logoUploading}
              leadingIcon={<Save aria-hidden="true" />}
            >
              {form.isSubmitting
                ? 'Saving…'
                : school === null
                  ? values.inviteAdmin
                    ? 'Create school and invite admin'
                    : 'Create school'
                  : values.inviteAdmin
                    ? 'Create School Admin'
                    : 'Finish'}
            </Button>
          </div>
        )}
        {logoUploading && (
          <p className={styles.muted} role="status">
            Waiting for the logo upload to finish…
          </p>
        )}
      </form>
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

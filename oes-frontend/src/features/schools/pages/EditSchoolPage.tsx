import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useForm } from '@/hooks/use-form';
import { useSchool, useSchoolOptions, useUpdateSchool } from '@/hooks/use-school-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type School, type SchoolOptions } from '@/types/schools';

import { SchoolDetailsFields } from '../components/SchoolDetailsFields';
import { SchoolStatusBadge } from '../components/SchoolStatusBadge';
import { bindDetails } from '../details-bindings';
import { listPathFrom, SCHOOL_PATHS } from '../paths';
import {
  DETAILS_VALIDATION,
  detailsFromSchool,
  saveFailureMessage,
  type SchoolDetailsValues,
  schoolServerErrors,
  toDetailsInput,
} from '../school-form-model';

import styles from '../Schools.module.css';

/** Edit a school's details, logo and grades. The code is fixed; status has its own actions. */
export function EditSchoolPage() {
  const { schoolId = '' } = useParams();
  const location = useLocation();
  const school = useSchool(schoolId);
  const options = useSchoolOptions();

  if (school.isPending || options.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (school.isError || options.isError) {
    const kind = school.isError ? normalizeApiError(school.error).kind : 'server';
    return (
      <div className={styles.page}>
        <PageHeader title="Edit school" />
        <ErrorState
          title={kind === 'notFound' ? 'School not found' : 'The school could not be loaded'}
          message={kind === 'forbidden' ? 'You do not have permission to edit schools.' : undefined}
          onRetry={
            kind === 'notFound' || kind === 'forbidden'
              ? undefined
              : () => {
                  void school.refetch();
                  void options.refetch();
                }
          }
        />
        <Link to={listPathFrom(location.state)}>Back to schools</Link>
      </div>
    );
  }
  // Keyed by the school, so the form starts from the loaded values.
  return <EditForm key={school.data.id} school={school.data} options={options.data} />;
}

function EditForm({ school, options }: { school: School; options: SchoolOptions }) {
  const location = useLocation();
  // Carries the list's search and filters along (see paths.ts).
  const returnState: unknown = location.state;
  const update = useUpdateSchool(school.id);
  const [saved, setSaved] = useState<School | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const current = saved ?? school;

  const form = useForm<SchoolDetailsValues>({
    initialValues: detailsFromSchool(school),
    validate: DETAILS_VALIDATION,
    onSubmit: async (values) => {
      setSaved(null);
      try {
        const result = await update.mutateAsync(toDetailsInput(values));
        // useForm adopts the submitted values as the new saved state.
        setSaved(result);
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(schoolServerErrors(error))) {
          form.setFieldError(field as keyof SchoolDetailsValues, message);
        }
        throw error;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting);
  const failure = form.submitError === null ? null : saveFailureMessage(form.submitError, 'school');

  return (
    <div className={styles.page}>
      <PageHeader
        title={`Edit ${current.name}`}
        description="Change the details, logo and grades. Fields marked * are required."
        breadcrumbs={
          <Link to={SCHOOL_PATHS.detail(school.id)} state={returnState}>
            Back to the school
          </Link>
        }
      />
      <form
        noValidate
        aria-label="Edit school"
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <Card>
          <div className={styles.form}>
            <div className={styles.fields}>
              <TextInput
                label="School code"
                value={current.code}
                readOnly
                inputClassName={styles.codeValue}
                helperText="The code identifies the school and cannot be changed."
              />
              <div className={styles.fact}>
                <span className={styles.muted}>Status</span>
                <span className={styles.inline}>
                  <SchoolStatusBadge status={current.status} />
                  <Link to={SCHOOL_PATHS.detail(school.id)} state={returnState}>
                    Change on the school page
                  </Link>
                </span>
              </div>
            </div>
            <SchoolDetailsFields
              form={bindDetails(form)}
              options={options}
              savedLogo={{ schoolId: school.id, logoId: current.logo?.id ?? null }}
              onLogoUploadingChange={setLogoUploading}
            />
          </div>
        </Card>

        {failure && (
          <Alert status="error" title="Changes not saved">
            {failure} Your changes are still in the form.
          </Alert>
        )}
        {saved && !form.isDirty && (
          <Alert
            status="success"
            title="Changes saved"
            action={
              <Link to={SCHOOL_PATHS.detail(school.id)} state={returnState}>
                View school
              </Link>
            }
          >
            {saved.name} was updated.
          </Alert>
        )}

        <div className={styles.actions}>
          <Button
            variant="tertiary"
            disabled={!form.isDirty || form.isSubmitting}
            onClick={() => {
              form.reset();
            }}
          >
            Discard changes
          </Button>
          <Button
            type="submit"
            size="lg"
            loading={form.isSubmitting}
            disabled={logoUploading || !form.isDirty}
            leadingIcon={<Save aria-hidden="true" />}
          >
            {form.isSubmitting ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}

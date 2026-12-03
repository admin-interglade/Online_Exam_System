import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { AtSign, Phone, Save, UserRound } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import {
  useCreateSchoolAdminAccount,
  useSchoolAdmin,
  useSchoolChoices,
  useUpdateSchoolAdminAccount,
} from '@/hooks/use-school-admin-queries';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolAdminAccount } from '@/types/school-admins';
import { type School } from '@/types/schools';

import {
  ACCOUNT_VALIDATION,
  accountServerErrors,
  type AccountValues,
  changedInput,
  EMPTY_ACCOUNT,
  saveFailure,
  toInput,
  valuesFromAccount,
} from '../account-form-model';
import { listPathFrom, SCHOOL_ADMIN_PATHS } from '../paths';

import styles from '../SchoolAdmins.module.css';

/** Add a School Admin (`/new`) or edit one (`/:accountId/edit`). */
export function SchoolAdminFormPage() {
  const { accountId } = useParams();
  const schools = useSchoolChoices();
  if (accountId) return <EditLoader id={accountId} schools={schools} />;
  if (schools.isPending) return <Loading />;
  if (schools.isError) {
    return (
      <ErrorState
        title="The school list could not be loaded"
        onRetry={() => void schools.refetch()}
        retrying={schools.isFetching}
      />
    );
  }
  return <AccountForm schools={schools.data} account={null} />;
}

function Loading() {
  return (
    <div className={styles.page} aria-busy="true">
      <Skeleton height="var(--size-control-lg)" />
      <Skeleton height="var(--size-modal-sm)" />
    </div>
  );
}

function EditLoader({ id, schools }: { id: string; schools: ReturnType<typeof useSchoolChoices> }) {
  const account = useSchoolAdmin(id);
  const location = useLocation();
  if (account.isPending || schools.isPending) return <Loading />;
  if (account.isError || schools.isError) {
    const kind = account.isError ? normalizeApiError(account.error).kind : 'server';
    return (
      <div className={styles.page}>
        <ErrorState
          title={kind === 'notFound' ? 'School Admin not found' : 'The account could not be loaded'}
          onRetry={
            kind === 'notFound'
              ? undefined
              : () => {
                  void account.refetch();
                  void schools.refetch();
                }
          }
        />
        <Link to={listPathFrom(location.state)}>Back to School Admins</Link>
      </div>
    );
  }
  return <AccountForm key={account.data.id} schools={schools.data} account={account.data} />;
}

function AccountForm({
  schools,
  account,
}: {
  schools: School[];
  account: SchoolAdminAccount | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const create = useCreateSchoolAdminAccount();
  const update = useUpdateSchoolAdminAccount(account?.id ?? '');
  const [saved, setSaved] = useState(false);
  const editing = account !== null;

  // New accounts go to active schools only; an edit also shows the current school.
  const schoolOptions = useMemo(
    () =>
      schools
        .filter((school) => school.status === 'ACTIVE' || school.id === account?.school?.id)
        .map((school) => ({
          value: school.id,
          label: `${school.name} (${school.code})${school.status === 'DEACTIVATED' ? ' – deactivated' : ''}`,
        })),
    [schools, account],
  );

  const form = useForm<AccountValues>({
    initialValues: account ? valuesFromAccount(account) : EMPTY_ACCOUNT,
    validate: ACCOUNT_VALIDATION,
    onSubmit: async (values) => {
      try {
        if (!account) {
          const result = await create.mutateAsync(toInput(values));
          setSaved(true);
          notify.success(
            result.account.invitation?.status === 'FAILED'
              ? `${result.account.email} was added, but the invitation email failed. Send it again from the account page.`
              : `${result.account.email} was added and invited.`,
            { title: 'School Admin added' },
          );
          await navigate(SCHOOL_ADMIN_PATHS.detail(result.account.id), { replace: true });
          return;
        }
        const changes = changedInput(values, account);
        if (Object.keys(changes).length === 0) return;
        const result = await update.mutateAsync(changes);
        setSaved(true);
        notify.success(
          changes.email !== undefined &&
            result.invitation &&
            result.invitation.status !== 'ACCEPTED'
            ? 'Saved. The earlier invitation link no longer works; send the invitation again to the new email.'
            : 'Changes saved.',
          { title: 'School Admin updated' },
        );
        await navigate(SCHOOL_ADMIN_PATHS.detail(account.id), { state: returnState });
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(accountServerErrors(error))) {
          form.setFieldError(field as keyof AccountValues, message);
        }
        throw error;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const school = form.getFieldProps('schoolId');
  const failure = form.submitError === null ? null : saveFailure(form.submitError);
  const backTo = account ? SCHOOL_ADMIN_PATHS.detail(account.id) : listPathFrom(returnState);

  return (
    <div className={styles.page}>
      <PageHeader
        title={account ? `Edit ${account.name ?? account.email}` : 'Add School Admin'}
        description={
          account
            ? 'Change contact details or move the account to another school. Fields marked * are required.'
            : 'The new School Admin receives an email invitation to set a password. A school can have several School Admins.'
        }
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {account ? 'Back to the account' : 'Back to School Admins'}
          </Link>
        }
      />
      <form
        noValidate
        aria-label={account ? 'Edit School Admin' : 'Add School Admin'}
        aria-busy={form.isSubmitting}
        className={styles.form}
        onSubmit={(event) => void form.handleSubmit(event)}
      >
        <Card>
          <div className={styles.fields}>
            <TextInput
              label="Full name"
              required
              maxLength={100}
              autoComplete="off"
              prefix={<UserRound aria-hidden="true" />}
              {...form.getInputProps('name')}
            />
            <TextInput
              label="Email address"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
              prefix={<AtSign aria-hidden="true" />}
              helperText={
                editing
                  ? 'Changing it cancels an invitation link that has not been used yet.'
                  : 'The invitation is sent here.'
              }
              {...form.getInputProps('email')}
            />
            <TextInput
              label="Contact number"
              type="tel"
              inputMode="tel"
              required
              maxLength={20}
              autoComplete="off"
              prefix={<Phone aria-hidden="true" />}
              {...form.getInputProps('mobile')}
            />
            <TextInput
              label="Username (optional)"
              maxLength={50}
              autoComplete="off"
              spellCheck={false}
              helperText="Lets them sign in with a name instead of their email."
              {...form.getInputProps('username')}
            />
            <Select
              label="School"
              required
              searchable
              options={schoolOptions}
              placeholder="Choose a school"
              className={styles.full}
              helperText={
                editing
                  ? `Currently ${account.school ? `${account.school.name} (${account.school.code})` : 'not set'}. Moving the account changes which school's data they manage.`
                  : 'Only active schools are listed.'
              }
              {...school}
            />
          </div>
        </Card>
        {editing && (
          <p className={styles.muted}>
            Role (School Admin), status and password are not edited here. Use deactivate, reactivate
            or password reset on the account page.
          </p>
        )}
        {failure && (
          <Alert status="error" title={account ? 'Changes not saved' : 'School Admin not added'}>
            {failure} Your input is still in the form.
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            variant="tertiary"
            disabled={form.isSubmitting}
            onClick={() => void navigate(backTo, { state: returnState })}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="lg"
            loading={form.isSubmitting}
            disabled={editing && !form.isDirty}
            leadingIcon={<Save aria-hidden="true" />}
          >
            {form.isSubmitting ? 'Saving…' : account ? 'Save changes' : 'Add and send invitation'}
          </Button>
        </div>
      </form>
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}

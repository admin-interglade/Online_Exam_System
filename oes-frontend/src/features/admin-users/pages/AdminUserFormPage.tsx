import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { AtSign, Phone, Save, UserRound } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Textarea } from '@/components/inputs/Textarea';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import {
  useAdminUser,
  useInviteAdminUser,
  useUpdateAdminUser,
} from '@/hooks/use-admin-user-queries';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type AdminRole,
  type AdminUser,
  type AdminUserInput,
  type AdminUserUpdate,
} from '@/types/admin-users';

import {
  ADMIN_VALIDATION,
  adminServerErrors,
  type AdminValues,
  changedInput,
  EMPTY_ADMIN,
  saveFailure,
  toInput,
  valuesFromAccount,
} from '../account-form-model';
import { LAST_ADMIN_TEXT, ROLE_DESCRIPTION, ROLE_LABEL, who } from '../account-labels';
import { ADMIN_USER_PATHS, listPathFrom } from '../paths';

import styles from '../AdminUsers.module.css';

const ROLE_OPTIONS = (['PORTAL_ADMIN', 'ORGANIZATION_ADMIN'] as const).map((role) => ({
  value: role,
  label: ROLE_LABEL[role],
}));

/** Invite an administrator (`/new`) or edit one (`/:accountId/edit`). */
export function AdminUserFormPage() {
  const { accountId } = useParams();
  if (accountId) return <EditLoader id={accountId} />;
  return <AdminForm account={null} />;
}

function EditLoader({ id }: { id: string }) {
  const account = useAdminUser(id);
  const location = useLocation();
  if (account.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (account.isError) {
    const kind = normalizeApiError(account.error).kind;
    return (
      <div className={styles.page}>
        <ErrorState
          title={kind === 'notFound' ? 'Admin user not found' : 'The account could not be loaded'}
          onRetry={kind === 'notFound' ? undefined : () => void account.refetch()}
        />
        <Link to={listPathFrom(location.state)}>Back to admin users</Link>
      </div>
    );
  }
  return <AdminForm key={account.data.id} account={account.data} />;
}

/** What the confirmation step is about to send. */
type Confirmation =
  { kind: 'invite'; input: AdminUserInput } | { kind: 'role'; changes: AdminUserUpdate };

function AdminForm({ account }: { account: AdminUser | null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnState: unknown = location.state;
  const notify = useNotify();
  const invite = useInviteAdminUser();
  const update = useUpdateAdminUser(account?.id ?? '');
  const [saved, setSaved] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmError, setConfirmError] = useState<unknown>(null);
  const editing = account !== null;
  const contactLocked = editing && !account.contactEditable;
  const roleLocked = editing && !account.allowedActions.includes('CHANGE_ROLE');

  const sendInvite = async (input: AdminUserInput) => {
    const result = await invite.mutateAsync(input);
    setSaved(true);
    notify.success(
      result.replayed
        ? `${result.account.email} was already invited with these details; nothing new was sent.`
        : result.account.invitation?.status === 'FAILED'
          ? `${result.account.email} was invited, but the email failed. Send it again from the account page.`
          : `An invitation was sent to ${result.account.email}.`,
      { title: 'Admin invited' },
    );
    await navigate(ADMIN_USER_PATHS.detail(result.account.id), { replace: true });
  };

  const saveChanges = async (target: AdminUser, changes: AdminUserUpdate) => {
    const result = await update.mutateAsync(changes);
    setSaved(true);
    notify.success(
      changes.email !== undefined && result.invitation && result.invitation.status !== 'ACCEPTED'
        ? 'Saved. The earlier invitation link no longer works; send the invitation again to the new email.'
        : changes.role !== undefined
          ? `${who(result)} is now ${ROLE_LABEL[result.role]}. The change applies from their next request.`
          : 'Changes saved.',
      { title: 'Admin updated' },
    );
    await navigate(ADMIN_USER_PATHS.detail(target.id), { state: returnState });
  };

  const showServerErrors = (error: unknown) => {
    for (const [field, message] of Object.entries(adminServerErrors(error))) {
      form.setFieldError(field as keyof AdminValues, message);
    }
  };

  const form = useForm<AdminValues>({
    initialValues: account ? valuesFromAccount(account) : EMPTY_ADMIN,
    validate: ADMIN_VALIDATION,
    onSubmit: async (values) => {
      setConfirmError(null);
      if (!account) {
        // Inviting grants administrative access: always confirm first.
        setConfirmation({ kind: 'invite', input: toInput(values) });
        return;
      }
      const changes = changedInput(values, account);
      if (Object.keys(changes).length === 0) return;
      if (changes.role !== undefined) {
        setConfirmation({ kind: 'role', changes });
        return;
      }
      try {
        await saveChanges(account, changes);
      } catch (error: unknown) {
        showServerErrors(error);
        throw error;
      }
    },
  });
  const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting && !saved);
  const role = form.getFieldProps('role');
  const failureSource = confirmError ?? form.submitError;
  const failure = failureSource === null ? null : saveFailure(failureSource);
  const backTo = account ? ADMIN_USER_PATHS.detail(account.id) : listPathFrom(returnState);
  const nextRole =
    confirmation?.kind === 'invite' ? confirmation.input.role : confirmation?.changes.role;

  return (
    <div className={styles.page}>
      <PageHeader
        title={account ? `Edit ${who(account)}` : 'Invite admin'}
        description={
          account
            ? 'Change the name or role. Fields marked * are required.'
            : 'The new admin receives an email invitation to set a password. You confirm before it is sent.'
        }
        breadcrumbs={
          <Link to={backTo} state={returnState}>
            {account ? 'Back to the account' : 'Back to admin users'}
          </Link>
        }
      />
      <form
        noValidate
        aria-label={account ? 'Edit admin user' : 'Invite admin'}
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
              disabled={contactLocked}
              prefix={<AtSign aria-hidden="true" />}
              helperText={
                contactLocked
                  ? 'Locked after the invitation was accepted. They can change it from their own account.'
                  : editing
                    ? 'Changing it cancels the invitation link that was sent.'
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
              disabled={contactLocked}
              prefix={<Phone aria-hidden="true" />}
              helperText={contactLocked ? 'Locked after the invitation was accepted.' : undefined}
              {...form.getInputProps('mobile')}
            />
            <RadioGroup
              legend="Role"
              required
              className={styles.full}
              options={ROLE_OPTIONS}
              disabled={roleLocked}
              helperText={
                roleLocked && account.lastActiveOrganizationAdmin
                  ? LAST_ADMIN_TEXT
                  : role.value
                    ? ROLE_DESCRIPTION[role.value]
                    : 'Organization Admins can also manage revenue, settings and administrator accounts.'
              }
              name={role.name}
              value={role.value}
              error={role.error}
              onBlur={role.onBlur}
              onChange={(value) => {
                role.onChange(value as AdminRole);
              }}
            />
            {editing && (
              <Textarea
                label="Reason (optional)"
                maxLength={500}
                rows={2}
                className={styles.full}
                helperText="Recorded in the account history with the change."
                {...form.getInputProps('reason')}
              />
            )}
          </div>
        </Card>
        {editing && (
          <p className={styles.muted}>
            Status and password are not edited here. Use deactivate, reactivate or password reset on
            the account page.
          </p>
        )}
        {failure && (
          <Alert status="error" title={account ? 'Changes not saved' : 'Admin not invited'}>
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
            {form.isSubmitting ? 'Saving…' : account ? 'Save changes' : 'Review invitation'}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={confirmation !== null}
        title={
          confirmation?.kind === 'invite'
            ? `Invite ${confirmation.input.name} as ${ROLE_LABEL[confirmation.input.role]}?`
            : account?.isSelf
              ? `Change your own role to ${nextRole ? ROLE_LABEL[nextRole] : ''}?`
              : `Make ${account ? who(account) : ''} ${nextRole ? ROLE_LABEL[nextRole] : ''}?`
        }
        description={
          confirmation?.kind === 'invite'
            ? `An invitation link goes to ${confirmation.input.email}. ${ROLE_DESCRIPTION[confirmation.input.role]}`
            : account?.isSelf && nextRole === 'PORTAL_ADMIN'
              ? 'You will lose access to revenue, organization settings and administrator accounts from your next request.'
              : nextRole
                ? `${ROLE_DESCRIPTION[nextRole]} The change applies from their next request.`
                : undefined
        }
        confirmLabel={confirmation?.kind === 'invite' ? 'Send invitation' : 'Change role'}
        tone={account?.isSelf ? 'danger' : 'default'}
        onCancel={() => {
          setConfirmation(null);
        }}
        onConfirm={async () => {
          if (!confirmation) return;
          if (confirmation.kind === 'invite') await sendInvite(confirmation.input);
          else if (account) await saveChanges(account, confirmation.changes);
          setConfirmation(null);
        }}
        onError={(error) => {
          setConfirmation(null);
          setConfirmError(error);
          showServerErrors(error);
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}

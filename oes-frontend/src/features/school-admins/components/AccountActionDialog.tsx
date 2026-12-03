import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useNotify } from '@/hooks/use-notify';
import { type SchoolAdminCommand, useSchoolAdminCommand } from '@/hooks/use-school-admin-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolAdminAccount } from '@/types/school-admins';

import { ACCESS_TEXT } from '../account-labels';

export interface PendingAction {
  account: SchoolAdminAccount;
  command: SchoolAdminCommand;
}

const who = (account: SchoolAdminAccount) =>
  `${account.name ?? account.email}${account.school ? ` (${account.school.name})` : ''}`;

function failure(error: unknown, command: SchoolAdminCommand): string {
  const apiError = normalizeApiError(error);
  if (apiError.kind === 'rateLimited') {
    return command === 'reset'
      ? 'A password reset email was sent to this account recently. Wait a few minutes before sending another.'
      : 'This was done a moment ago. Wait a minute before trying again.';
  }
  if (apiError.kind === 'conflict') {
    return command === 'reset'
      ? 'This account cannot use a password reset right now. Refresh to see its current status.'
      : 'The account changed in the meantime. Refresh and try again.';
  }
  if (apiError.kind === 'notFound') return 'This account no longer exists.';
  if (apiError.kind === 'forbidden') return 'You do not have permission to do this.';
  return apiError.userMessage;
}

/**
 * Confirms and runs one account action. The dialog blocks repeat clicks while the request runs,
 * and a success message appears only after the backend confirmed it.
 */
export function AccountActionDialog({
  pending,
  onClose,
}: {
  pending: PendingAction | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const command = useSchoolAdminCommand();
  const account = pending?.account;
  const target = account ? who(account) : '';

  const copy = {
    deactivate: {
      title: `Deactivate ${target}?`,
      description:
        'They will be signed out at once and cannot sign in or open any school pages until the account is reactivated. Nothing is deleted.',
      confirm: 'Deactivate account',
      tone: 'danger' as const,
    },
    reactivate: {
      title: `Reactivate ${target}?`,
      description:
        'They can sign in again once their invitation is accepted and their school is active.',
      confirm: 'Reactivate account',
      tone: 'default' as const,
    },
    reset: {
      title: `Send a password reset email to ${target}?`,
      description: `A single-use link that expires goes to ${account?.email ?? ''}. You will not see the link, and their current password keeps working until they use it.`,
      confirm: 'Send reset email',
      tone: 'default' as const,
    },
    invite: {
      title: `Send the invitation to ${target} again?`,
      description: `A new link goes to ${account?.email ?? ''}; earlier links stop working.`,
      confirm: 'Send invitation',
      tone: 'default' as const,
    },
  }[pending?.command ?? 'reset'];

  return (
    <ConfirmDialog
      open={pending !== null}
      tone={copy.tone}
      title={copy.title}
      description={copy.description}
      confirmLabel={copy.confirm}
      onCancel={onClose}
      onConfirm={async () => {
        if (!pending || command.isPending) return;
        const outcome = await command.mutateAsync({
          id: pending.account.id,
          command: pending.command,
        });
        if (outcome.kind === 'status') {
          const { account: updated, sessionsRevoked } = outcome.result;
          notify.success(
            updated.status === 'DEACTIVATED'
              ? `${who(updated)} is deactivated.${sessionsRevoked > 0 ? ` ${String(sessionsRevoked)} session(s) ended.` : ''}`
              : `${who(updated)} is active again. ${ACCESS_TEXT[updated.access]}`,
            { title: 'Status changed' },
          );
        } else if (outcome.kind === 'reset') {
          if (outcome.result.status === 'SENT') {
            notify.success(`A password reset email was sent to ${pending.account.email}.`, {
              title: 'Reset email sent',
            });
          } else {
            notify.error('The reset email could not be sent. Try again in a moment.', {
              title: 'Reset email failed',
            });
          }
        } else if (outcome.result.invitation?.status === 'FAILED') {
          notify.error('The invitation email could not be sent. Try again in a moment.', {
            title: 'Invitation failed',
          });
        } else {
          notify.success(`A new invitation was sent to ${pending.account.email}.`, {
            title: 'Invitation sent',
          });
        }
        onClose();
      }}
      onError={(error) => {
        notify.error(failure(error, pending?.command ?? 'reset'), { title: 'Not done' });
      }}
    />
  );
}

import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { type AdminUserCommand, useAdminUserCommand } from '@/hooks/use-admin-user-queries';
import { useNotify } from '@/hooks/use-notify';
import { type AdminUser } from '@/types/admin-users';

import { actionFailure } from '../account-actions';
import { ROLE_LABEL, STATUS_TEXT, who } from '../account-labels';

export interface PendingAction {
  account: AdminUser;
  command: AdminUserCommand;
}

const target = (account: AdminUser) => `${who(account)} (${ROLE_LABEL[account.role]})`;

/**
 * Confirms and runs one account action. The dialog blocks repeat clicks while the request runs,
 * and a success message appears only after the backend confirmed it.
 */
export function AdminActionDialog({
  pending,
  onClose,
}: {
  pending: PendingAction | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const command = useAdminUserCommand();
  const account = pending?.account;
  const name = account ? target(account) : '';
  const self = account?.isSelf === true;

  const copy = {
    deactivate: {
      title: self ? 'Deactivate your own account?' : `Deactivate ${name}?`,
      description: self
        ? 'You will be signed out at once and cannot sign in again until another Organization Admin reactivates you. Nothing is deleted.'
        : 'They will be signed out at once and cannot sign in until the account is reactivated. Nothing is deleted.',
      confirm: 'Deactivate account',
      tone: 'danger' as const,
    },
    reactivate: {
      title: `Reactivate ${name}?`,
      description:
        'They can sign in again with their current password (or once their invitation is accepted).',
      confirm: 'Reactivate account',
      tone: 'default' as const,
    },
    reset: {
      title: `Send a password reset email to ${name}?`,
      description: `A single-use link that expires goes to ${account?.email ?? ''}. You will not see the link, and their current password keeps working until they use it.`,
      confirm: 'Send reset email',
      tone: 'default' as const,
    },
    invite: {
      title: `Send the invitation to ${name} again?`,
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
            updated.status === 'INACTIVE'
              ? `${who(updated)} is deactivated.${sessionsRevoked > 0 ? ` ${String(sessionsRevoked)} session(s) ended.` : ''}`
              : `${who(updated)} is active again. ${STATUS_TEXT[updated.status]}`,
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
        notify.error(actionFailure(error, pending?.command ?? 'reset'), { title: 'Not done' });
      }}
    />
  );
}

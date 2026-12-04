import { type AdminUserCommand } from '@/hooks/use-admin-user-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type AdminAction, type AdminUser } from '@/types/admin-users';

import { LAST_ADMIN_ERROR } from './account-labels';

/** Actions in display order; each is offered only when the backend lists it. */
export const COMMAND_ACTIONS: readonly {
  action: AdminAction;
  command: AdminUserCommand;
  label: string;
  danger?: boolean;
}[] = [
  { action: 'RESEND_INVITATION', command: 'invite', label: 'Send invitation again' },
  { action: 'RESET_PASSWORD', command: 'reset', label: 'Send password reset' },
  { action: 'REACTIVATE', command: 'reactivate', label: 'Reactivate' },
  { action: 'DEACTIVATE', command: 'deactivate', label: 'Deactivate', danger: true },
];

export function availableCommands(account: AdminUser) {
  return COMMAND_ACTIONS.filter((item) => account.allowedActions.includes(item.action));
}

/** What went wrong with an account action, in plain language. */
export function actionFailure(error: unknown, command: AdminUserCommand): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'LAST_ORGANIZATION_ADMIN') return LAST_ADMIN_ERROR;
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

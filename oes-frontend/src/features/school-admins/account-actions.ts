import { type SchoolAdminCommand } from '@/hooks/use-school-admin-queries';
import { type SchoolAdminAccount, type SchoolAdminAction } from '@/types/school-admins';

/** Actions in display order; each is offered only when the backend lists it. */
export const COMMAND_ACTIONS: readonly {
  action: SchoolAdminAction;
  command: SchoolAdminCommand;
  label: string;
  danger?: boolean;
}[] = [
  { action: 'RESEND_INVITATION', command: 'invite', label: 'Send invitation again' },
  { action: 'RESET_PASSWORD', command: 'reset', label: 'Send password reset' },
  { action: 'REACTIVATE', command: 'reactivate', label: 'Reactivate' },
  { action: 'DEACTIVATE', command: 'deactivate', label: 'Deactivate', danger: true },
];

export function availableCommands(account: SchoolAdminAccount) {
  return COMMAND_ACTIONS.filter((item) => account.allowedActions.includes(item.action));
}

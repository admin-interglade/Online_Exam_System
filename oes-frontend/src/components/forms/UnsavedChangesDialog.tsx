import { type Blocker } from 'react-router';

import { ConfirmDialog } from '@/components/modals/ConfirmDialog';

export interface UnsavedChangesDialogProps {
  /** The blocker returned by useUnsavedChangesWarning. */
  blocker: Blocker;
}

/** Asks the user to confirm leaving a page with unsaved changes. */
export function UnsavedChangesDialog({ blocker }: UnsavedChangesDialogProps) {
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title="Discard unsaved changes?"
      description="You have changes that have not been saved. If you leave now, they will be lost."
      confirmLabel="Discard changes"
      cancelLabel="Keep editing"
      tone="danger"
      onConfirm={() => blocker.proceed?.()}
      onCancel={() => blocker.reset?.()}
    />
  );
}

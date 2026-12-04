import { ReasonDialog } from '@/features/students/components/ReasonDialog';
import { useNotify } from '@/hooks/use-notify';
import { useSchoolStudentStatus } from '@/hooks/use-school-students-queries';

import { actionFailure } from '../labels';

export interface StatusTarget {
  student: { id: string; name: string };
  action: 'deactivate' | 'reactivate';
}

/** Deactivate or reactivate a student of the school, with a recorded reason. */
export function StatusChangeDialog({
  target,
  onClose,
}: {
  target: StatusTarget | null;
  onClose: () => void;
}) {
  const change = useSchoolStudentStatus();
  const notify = useNotify();
  const deactivating = target?.action === 'deactivate';
  const name = target?.student.name ?? '';

  return (
    <ReasonDialog
      open={target !== null}
      title={deactivating ? `Deactivate ${name}?` : `Reactivate ${name}?`}
      description={
        deactivating
          ? 'The student is signed out and can no longer sign in or take exams. Payments, attempts and results are kept, and you can reactivate the account later.'
          : 'The student can sign in again with their existing details.'
      }
      confirmLabel={deactivating ? 'Deactivate' : 'Reactivate'}
      tone={deactivating ? 'danger' : 'default'}
      failureMessage={actionFailure}
      onCancel={onClose}
      onConfirm={async (reason) => {
        if (!target) return;
        await change.mutateAsync({ id: target.student.id, action: target.action, reason });
        notify.success(deactivating ? `${name} was deactivated.` : `${name} was reactivated.`);
        onClose();
      }}
    />
  );
}

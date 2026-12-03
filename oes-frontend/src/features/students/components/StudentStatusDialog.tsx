import { useNotify } from '@/hooks/use-notify';
import { useStudentStatus } from '@/hooks/use-student-admin-queries';
import { type StudentSummary } from '@/types/students';

import { actionFailure } from '../errors';
import { STATUS_LABELS } from '../labels';
import { ReasonDialog } from './ReasonDialog';

export interface StatusTarget {
  student: Pick<StudentSummary, 'id' | 'name' | 'status'>;
  action: 'deactivate' | 'reactivate';
}

/** Deactivate or reactivate a student with a reason; shows the status the backend returns. */
export function StudentStatusDialog({
  target,
  onClose,
}: {
  target: StatusTarget | null;
  onClose: () => void;
}) {
  const notify = useNotify();
  const mutation = useStudentStatus();
  const deactivating = target?.action === 'deactivate';
  const name = target ? target.student.name : '';

  return (
    <ReasonDialog
      open={target !== null}
      tone={deactivating ? 'danger' : 'default'}
      title={deactivating ? `Deactivate ${name}?` : `Reactivate ${name}?`}
      description={
        deactivating
          ? 'The student is signed out at once and cannot sign in, register for exams or take them until the account is reactivated. Payments, attempts and results are kept.'
          : 'The account goes back to the status it had before it was deactivated, and the student can sign in again.'
      }
      confirmLabel={deactivating ? 'Deactivate account' : 'Reactivate account'}
      onCancel={onClose}
      failureMessage={actionFailure}
      onConfirm={async (reason) => {
        if (!target) return;
        const result = await mutation.mutateAsync({
          id: target.student.id,
          action: target.action,
          reason,
        });
        notify.success(
          `${result.student.name} is now ${STATUS_LABELS[result.student.status].toLowerCase()}.`,
          { title: 'Status changed' },
        );
        onClose();
      }}
    />
  );
}

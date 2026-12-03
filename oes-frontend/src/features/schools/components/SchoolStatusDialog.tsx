import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useNotify } from '@/hooks/use-notify';
import { useSetSchoolStatus } from '@/hooks/use-school-queries';
import { type School } from '@/types/schools';

import { saveFailureMessage } from '../school-form-model';

export interface SchoolStatusDialogProps {
  /** The school to change, or `null` when the dialog is closed. */
  school: Pick<School, 'id' | 'name' | 'code' | 'status'> | null;
  onClose: () => void;
}

/**
 * Confirms deactivating (or activating) a school. The new status shown afterwards is the one
 * the backend returns; the page never assumes it. Nothing is deleted.
 */
export function SchoolStatusDialog({ school, onClose }: SchoolStatusDialogProps) {
  const notify = useNotify();
  const setStatus = useSetSchoolStatus();
  const deactivating = school?.status === 'ACTIVE';
  const name = school ? school.name : '';

  return (
    <ConfirmDialog
      open={school !== null}
      tone={deactivating ? 'danger' : 'default'}
      title={deactivating ? `Deactivate ${name}?` : `Activate ${name}?`}
      description={
        deactivating ? (
          <>
            School Admins of this school will be signed out at once and cannot sign in while it is
            deactivated. The school is hidden from student registration. Students and all their
            records are kept, and students can still sign in. You can activate the school again
            later.
          </>
        ) : (
          <>
            The school appears in student registration again and its School Admins can sign in
            again.
          </>
        )
      }
      confirmLabel={deactivating ? 'Deactivate school' : 'Activate school'}
      onCancel={onClose}
      onConfirm={async () => {
        if (!school) return;
        const result = await setStatus.mutateAsync({
          id: school.id,
          action: deactivating ? 'deactivate' : 'activate',
        });
        const now = result.school.status === 'ACTIVE' ? 'active' : 'deactivated';
        notify.success(
          result.sessionsRevoked > 0
            ? `${result.school.name} is now ${now}. ${String(result.sessionsRevoked)} School Admin ${result.sessionsRevoked === 1 ? 'session was' : 'sessions were'} ended.`
            : `${result.school.name} is now ${now}.`,
          { title: 'Status changed' },
        );
        onClose();
      }}
      onError={(error) => {
        notify.error(saveFailureMessage(error, 'status'), { title: 'Status not changed' });
      }}
    />
  );
}

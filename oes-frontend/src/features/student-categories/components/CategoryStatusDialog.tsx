import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { useSetStudentCategoryActive } from '@/hooks/use-student-category-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentCategory } from '@/types/student-categories';

import {
  categoryFieldErrorsFrom,
  categorySaveErrorText,
  isStaleConflict,
  STALE_MESSAGE,
} from '../category-form-model';

export interface CategoryStatusDialogProps {
  category: StudentCategory;
  onClose: () => void;
  onDone: (message: string) => void;
}

/**
 * Activates or deactivates a category after confirmation. The `updatedAt` the list showed is
 * sent, so a category someone else changed in the meantime is refused; the list is then
 * reloaded (every category write refreshes it) and the admin can try again from there.
 */
export function CategoryStatusDialog({ category, onClose, onDone }: CategoryStatusDialogProps) {
  const setActive = useSetStudentCategoryActive();
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const activate = !category.active;

  const confirm = () => {
    if (setActive.isPending) return;
    setFailure(null);
    setActive.mutate(
      { id: category.id, active: activate, expectedUpdatedAt: category.updatedAt },
      {
        onSuccess: () => {
          onDone(`“${category.name}” is now ${activate ? 'active' : 'inactive'}.`);
        },
        onError: (error) => {
          const apiError = normalizeApiError(error);
          const stale = isStaleConflict(apiError);
          // An overlap is reported on `minAge` with the other category's name.
          const overlap = categoryFieldErrorsFrom(apiError).minAge;
          setFailure({
            message: stale
              ? `${STALE_MESSAGE} Close this window: the list now shows the latest values.`
              : (overlap ?? categorySaveErrorText(apiError, 'change category status')),
            stale,
          });
        },
      },
    );
  };

  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      preventClose={setActive.isPending}
      title={activate ? `Activate “${category.name}”?` : `Deactivate “${category.name}”?`}
      description={
        activate
          ? 'The category will be offered to students and can be assigned to new exams. The server refuses this if it overlaps another active category.'
          : 'The category stays on its students and exams, but it is no longer offered and cannot be assigned to new exams.'
      }
      footer={
        <>
          <Button variant="secondary" disabled={setActive.isPending} onClick={onClose}>
            {failure?.stale ? 'Close' : 'Cancel'}
          </Button>
          {!failure?.stale && (
            <Button
              variant={activate ? 'primary' : 'danger'}
              loading={setActive.isPending}
              onClick={confirm}
            >
              {activate ? 'Activate category' : 'Deactivate category'}
            </Button>
          )}
        </>
      }
    >
      {failure && (
        <Alert
          status={failure.stale ? 'warning' : 'error'}
          title={failure.stale ? 'Changed by someone else' : 'Not changed'}
        >
          {failure.message}
        </Alert>
      )}
    </Modal>
  );
}

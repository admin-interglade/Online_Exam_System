import { useState } from 'react';
import { Plus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns/types';
import { useAccess } from '@/hooks/use-access';
import { useNotify } from '@/hooks/use-notify';
import { type StudentCategory } from '@/types/student-categories';

import { CATEGORIES_MANAGE, CATEGORY_CONTRACT, EXAM_CONFIG_VIEW } from '../access';
import { CategoryFormDialog } from '../components/CategoryFormDialog';
import { CategoryList } from '../components/CategoryList';
import { CategoryStatusDialog } from '../components/CategoryStatusDialog';
import { ExamEligibilityPanel } from '../components/ExamEligibilityPanel';

import styles from '../StudentCategories.module.css';

type OpenDialog =
  | { kind: 'create' }
  | { kind: 'edit'; category: StudentCategory }
  | { kind: 'status'; category: StudentCategory };

/**
 * Student category management (Portal / Organization Admin): list every category, create, edit,
 * activate and deactivate (`/admin/student-categories`; there is no delete). Below it, an exam's
 * own age range and practice limit (R20 / R22).
 */
export function StudentCategoriesPage() {
  const can = useAccess();
  const notify = useNotify();
  const mayManage = can(CATEGORIES_MANAGE);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const close = () => {
    setDialog(null);
  };

  const actions = (category: StudentCategory): DropdownItem[] => [
    ...(CATEGORY_CONTRACT.editCategory
      ? [
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () => {
              setDialog({ kind: 'edit', category });
            },
          },
        ]
      : []),
    ...(CATEGORY_CONTRACT.changeCategoryStatus
      ? [
          {
            id: 'status',
            label: category.active ? 'Deactivate' : 'Activate',
            tone: category.active ? ('danger' as const) : ('default' as const),
            onSelect: () => {
              setDialog({ kind: 'status', category });
            },
          },
        ]
      : []),
  ];
  const hasActions = CATEGORY_CONTRACT.editCategory || CATEGORY_CONTRACT.changeCategoryStatus;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Student categories"
        description="Age and grade groups that decide which exams a student can take."
        actions={
          mayManage && CATEGORY_CONTRACT.createCategory ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => {
                setDialog({ kind: 'create' });
              }}
            >
              Create category
            </Button>
          ) : undefined
        }
      />

      <CategoryList {...(mayManage && hasActions ? { actions } : {})} />
      {can(EXAM_CONFIG_VIEW) && <ExamEligibilityPanel />}

      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <CategoryFormDialog
          category={dialog.kind === 'edit' ? dialog.category : null}
          onClose={close}
          onSaved={(name) => {
            notify.success(
              dialog.kind === 'create'
                ? `Category “${name}” created.`
                : `Category “${name}” saved.`,
            );
            close();
          }}
        />
      )}
      {dialog?.kind === 'status' && (
        <CategoryStatusDialog
          category={dialog.category}
          onClose={close}
          onDone={(message) => {
            notify.success(message);
            close();
          }}
        />
      )}
    </div>
  );
}

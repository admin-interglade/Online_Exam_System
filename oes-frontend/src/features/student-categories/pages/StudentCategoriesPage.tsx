import { Plus } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { useAccess } from '@/hooks/use-access';

import { CATEGORIES_MANAGE, CATEGORY_CONTRACT, EXAM_CONFIG_VIEW } from '../access';
import { CategoryList } from '../components/CategoryList';
import { ExamEligibilityPanel } from '../components/ExamEligibilityPanel';

import styles from '../StudentCategories.module.css';

const CREATE_NOTE_ID = 'create-category-note';

/**
 * Student category management (Portal Admin). Today the backend contract covers two things:
 * the list of categories offered to students, and an exam's minimum and maximum age (R20, R22).
 * Creating, editing and deactivating categories stay switched off until a category API is
 * agreed (see docs/api-contracts/student-categories.md).
 */
export function StudentCategoriesPage() {
  const can = useAccess();
  const mayManage = can(CATEGORIES_MANAGE);
  const categoryApiPending =
    !CATEGORY_CONTRACT.createCategory ||
    !CATEGORY_CONTRACT.editCategory ||
    !CATEGORY_CONTRACT.changeCategoryStatus;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Student categories"
        description="Age and grade groups that decide which exams a student can take."
        actions={
          mayManage ? (
            <div className={styles.headerAction}>
              <Button
                leadingIcon={<Plus aria-hidden="true" />}
                disabled={!CATEGORY_CONTRACT.createCategory}
                aria-describedby={CATEGORY_CONTRACT.createCategory ? undefined : CREATE_NOTE_ID}
              >
                Create category
              </Button>
              {!CATEGORY_CONTRACT.createCategory && (
                <span id={CREATE_NOTE_ID} className={styles.note}>
                  Not available yet
                </span>
              )}
            </div>
          ) : undefined
        }
      />

      {categoryApiPending && (
        <Alert status="info" title="Category changes are not available yet">
          The server does not yet support creating, editing, activating or deactivating categories,
          so those actions are switched off. The list shows the categories currently offered to
          students; inactive categories and category status cannot be shown. You can view and change
          the age range of an exam below.
        </Alert>
      )}

      <CategoryList />
      {can(EXAM_CONFIG_VIEW) && <ExamEligibilityPanel />}
    </div>
  );
}

import { type SyntheticEvent, useId, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { DatePicker } from '@/components/inputs/DatePicker';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { Modal } from '@/components/modals/Modal';
import {
  useCreateStudentCategory,
  useUpdateStudentCategory,
} from '@/hooks/use-student-category-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { studentCategoryService } from '@/services/student-categories/student-category-service';
import { type StudentCategory } from '@/types/student-categories';

import {
  type CategoryField,
  categoryFieldErrorsFrom,
  type CategoryForm,
  categoryFormFrom,
  categorySaveErrorText,
  createInputFrom,
  GRADE_OPTIONS,
  isStaleConflict,
  MAX_CATEGORY_PRIORITY,
  updateInputFrom,
  validateCategoryForm,
} from '../category-form-model';
import { type FieldErrors } from '../category-model';

import styles from '../StudentCategories.module.css';

export interface CategoryFormDialogProps {
  /** `null` creates a new category. */
  category: StudentCategory | null;
  onClose: () => void;
  /** Called after the backend confirmed the save. */
  onSaved: (name: string) => void;
}

/**
 * Creates or edits a category. An edit sends only the changed fields with the `updatedAt` the
 * admin started from, so a change made by someone else in the meantime is refused (409) and can
 * be reloaded here. Entered values are kept when a save fails.
 */
export function CategoryFormDialog({ category, onClose, onSaved }: CategoryFormDialogProps) {
  const mode = category ? 'edit' : 'create';
  const formId = useId();
  const create = useCreateStudentCategory();
  const update = useUpdateStudentCategory();
  const [base, setBase] = useState<StudentCategory | null>(category);
  const [form, setForm] = useState<CategoryForm>(() => categoryFormFrom(category));
  const [errors, setErrors] = useState<FieldErrors<CategoryField>>({});
  const [saveError, setSaveError] = useState<{ message: string; stale: boolean } | null>(null);
  const [reloading, setReloading] = useState(false);
  const pending = create.isPending || update.isPending;

  const set = <K extends CategoryField>(field: K, value: CategoryForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const fail = (failure: unknown) => {
    const apiError = normalizeApiError(failure);
    setErrors(categoryFieldErrorsFrom(apiError));
    setSaveError({
      message: categorySaveErrorText(
        apiError,
        mode === 'create' ? 'create categories' : 'change categories',
      ),
      stale: isStaleConflict(apiError),
    });
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const found = validateCategoryForm(form, mode);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaveError(null);
    const done = (saved: StudentCategory) => {
      onSaved(saved.name);
    };
    if (!base) {
      create.mutate(createInputFrom(form), { onSuccess: done, onError: fail });
      return;
    }
    const input = updateInputFrom(form, base);
    if (!input) {
      setSaveError({ message: 'Nothing has changed.', stale: false });
      return;
    }
    update.mutate({ id: base.id, input }, { onSuccess: done, onError: fail });
  };

  /** Replaces the form with the latest saved values after a stale-version refusal. */
  const reload = async () => {
    if (!base) return;
    setReloading(true);
    try {
      const latest = await studentCategoryService.get(base.id);
      setBase(latest);
      setForm(categoryFormFrom(latest));
      setErrors({});
      setSaveError(null);
    } catch (failure: unknown) {
      setSaveError({
        message: `The latest values could not be loaded. ${normalizeApiError(failure).userMessage}`,
        stale: true,
      });
    } finally {
      setReloading(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={pending}
      title={mode === 'create' ? 'Create category' : 'Edit category'}
      description={
        base
          ? `${base.name} (${base.code}). Only the fields you change are saved.`
          : 'Students are placed in a category by their age and grade.'
      }
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending} disabled={reloading}>
            {mode === 'create' ? 'Create category' : 'Save changes'}
          </Button>
        </>
      }
    >
      {saveError && (
        <Alert
          status={saveError.stale ? 'warning' : 'error'}
          title={saveError.stale ? 'Changed by someone else' : 'Not saved'}
          action={
            saveError.stale && base ? (
              <Button variant="link" loading={reloading} onClick={() => void reload()}>
                Reload latest values
              </Button>
            ) : undefined
          }
        >
          {saveError.message}
        </Alert>
      )}
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <TextInput
          label="Category name"
          required
          maxLength={100}
          value={form.name}
          error={errors.name}
          onChange={(event) => {
            set('name', event.target.value);
          }}
        />
        {mode === 'create' && (
          <TextInput
            label="Code"
            helperText="Optional. Generated from the name when left empty."
            maxLength={50}
            value={form.code}
            error={errors.code}
            onChange={(event) => {
              set('code', event.target.value);
            }}
          />
        )}
        <div className={styles.pair}>
          <TextInput
            label="Minimum age (years)"
            required
            inputMode="numeric"
            value={form.minAge}
            error={errors.minAge}
            onChange={(event) => {
              set('minAge', event.target.value);
            }}
          />
          <TextInput
            label="Maximum age (years)"
            required
            inputMode="numeric"
            value={form.maxAge}
            error={errors.maxAge}
            onChange={(event) => {
              set('maxAge', event.target.value);
            }}
          />
        </div>
        <MultiSelect
          label="Grades"
          required
          clearable
          helperText="Consecutive grades, for example 5, 6 and 7."
          options={GRADE_OPTIONS}
          value={form.grades}
          error={errors.grades}
          onChange={(value) => {
            set('grades', value);
          }}
        />
        <DatePicker
          label="Age cut-off date"
          helperText="Optional. The date on which ages are counted."
          value={form.ageCutoffDate}
          error={errors.ageCutoffDate}
          onChange={(value) => {
            set('ageCutoffDate', value);
          }}
        />
        <TextInput
          label="Priority"
          required
          inputMode="numeric"
          helperText={`1 to ${String(MAX_CATEGORY_PRIORITY)}. The lower number wins when a student matches several categories.`}
          value={form.priority}
          error={errors.priority}
          onChange={(event) => {
            set('priority', event.target.value);
          }}
        />
        {mode === 'create' && (
          <Toggle
            label="Active"
            description="An active category is offered to students straight away."
            checked={form.active}
            onChange={(event) => {
              set('active', event.target.checked);
            }}
          />
        )}
      </form>
    </Modal>
  );
}

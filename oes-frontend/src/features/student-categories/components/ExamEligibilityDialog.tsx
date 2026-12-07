import { type SyntheticEvent, useId, useMemo, useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { DatePicker } from '@/components/inputs/DatePicker';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { Modal } from '@/components/modals/Modal';
import { useUpdateExamConfiguration } from '@/hooks/use-exam-configuration';
import { useEligibilityOptions } from '@/hooks/use-public-site-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type ExamEligibilityConfig } from '@/types/student-categories';

import { CATEGORY_CONTRACT } from '../access';
import {
  type EligibilityField,
  type EligibilityForm,
  eligibilityFormFrom,
  examAgeInputFrom,
  type FieldErrors,
  fieldErrorsFrom,
  formatAge,
  formatDate,
  saveErrorText,
  validateEligibilityForm,
} from '../category-model';
import { DetailsList } from './DetailsList';

import styles from '../StudentCategories.module.css';

export interface ExamEligibilityDialogProps {
  exam: ExamEligibilityConfig;
  onClose: () => void;
  /** Called once the backend has confirmed the save and the exam has been re-read. */
  onSaved: () => void;
}

/**
 * Edits an exam's eligibility settings (R22): form, then a review step, then save. Only fields
 * the confirmed request schema supports are shown, and only those are sent. Entered values are
 * kept when a save fails.
 */
export function ExamEligibilityDialog({ exam, onClose, onSaved }: ExamEligibilityDialogProps) {
  const support = CATEGORY_CONTRACT.examFields;
  const save = useUpdateExamConfiguration();
  const grades = useEligibilityOptions(support.grades);
  const formId = useId();
  const [form, setForm] = useState<EligibilityForm>(() => eligibilityFormFrom(exam));
  const [errors, setErrors] = useState<FieldErrors<EligibilityField>>({});
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const [saveError, setSaveError] = useState<string | null>(null);

  // The grade list always comes from the backend; nothing is hardcoded here.
  const gradeOptions = useMemo(
    () => (grades.data?.grades ?? []).map((grade) => ({ value: grade.id, label: grade.name })),
    [grades.data],
  );

  const set = <K extends EligibilityField>(field: K, value: EligibilityForm[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const review = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = validateEligibilityForm(form, support, gradeOptions);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      setSaveError(null);
      setStep('review');
    }
  };

  const confirm = () => {
    if (save.isPending) return;
    save.mutate(
      { id: exam.id, input: examAgeInputFrom(form) },
      {
        onSuccess: onSaved,
        onError: (failure) => {
          const apiError = normalizeApiError(failure);
          setErrors(fieldErrorsFrom(apiError));
          setSaveError(saveErrorText(apiError));
          setStep('edit');
        },
      },
    );
  };

  const reviewRows = [
    ...(support.name ? [{ label: 'Category name', value: form.name.trim() }] : []),
    { label: 'Minimum age', value: formatAge(Number(form.minAge.trim())) },
    { label: 'Maximum age', value: formatAge(Number(form.maxAge.trim())) },
    ...(support.grades
      ? [
          {
            label: 'Grades',
            value: gradeOptions
              .filter((option) => form.gradeIds.includes(option.value))
              .map((option) => option.label)
              .join(', '),
          },
        ]
      : []),
    ...(support.ageCutoffDate
      ? [
          {
            label: 'Age cut-off date',
            value: form.ageCutoffDate ? formatDate(form.ageCutoffDate) : 'Not set',
          },
        ]
      : []),
    ...(support.activeStatus
      ? [{ label: 'Category status', value: form.active ? 'Active' : 'Inactive' }]
      : []),
  ];

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={save.isPending}
      title={step === 'review' ? 'Review and save' : 'Edit age eligibility'}
      description={
        step === 'review'
          ? 'Check the details. Student eligibility changes only after the server confirms the save.'
          : `Exam ${exam.title ?? exam.id}. This does not change the exam's publication status.`
      }
      footer={
        step === 'edit' ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form={formId}>
              Review changes
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => {
                setStep('edit');
              }}
            >
              Back to edit
            </Button>
            <Button loading={save.isPending} onClick={confirm}>
              Save changes
            </Button>
          </>
        )
      }
    >
      {saveError && (
        <Alert status="error" title="Not saved">
          {saveError}
        </Alert>
      )}
      {step === 'review' ? (
        <DetailsList rows={reviewRows} />
      ) : (
        <form id={formId} className={styles.form} onSubmit={review} noValidate>
          {support.name && (
            <TextInput
              label="Category name"
              required
              value={form.name}
              error={errors.name}
              onChange={(event) => {
                set('name', event.target.value);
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
          {support.grades && (
            <MultiSelect
              label="Grades"
              required
              clearable
              options={gradeOptions}
              value={form.gradeIds}
              error={errors.gradeIds}
              disabled={!grades.data}
              emptyText="No grades are available."
              onChange={(value) => {
                set('gradeIds', value);
              }}
            />
          )}
          {support.ageCutoffDate && (
            <DatePicker
              label="Age cut-off date"
              value={form.ageCutoffDate}
              error={errors.ageCutoffDate}
              onChange={(value) => {
                set('ageCutoffDate', value);
              }}
            />
          )}
          {support.activeStatus && (
            <Toggle
              label="Category is active"
              description="An inactive category cannot be used for new exam assignments. This is separate from the exam's publication status."
              checked={form.active}
              onChange={(event) => {
                set('active', event.target.checked);
              }}
            />
          )}
        </form>
      )}
    </Modal>
  );
}

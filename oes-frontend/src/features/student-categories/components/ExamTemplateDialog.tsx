import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { Modal } from '@/components/modals/Modal';
import { useUpdateExamConfiguration } from '@/hooks/use-exam-configuration';
import { useUsableTemplateVersions } from '@/hooks/use-exam-template-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type ExamEligibilityConfig } from '@/types/student-categories';

import { saveErrorText } from '../category-model';
import { DetailsList } from './DetailsList';

import styles from '../StudentCategories.module.css';

export interface ExamTemplateDialogProps {
  exam: ExamEligibilityConfig;
  onClose: () => void;
  /** Called once the backend has confirmed the save and the exam has been re-read. */
  onSaved: () => void;
}

const NONE = '';

/**
 * Chooses the exam template version a DRAFT exam follows (R22 `templateVersionId`). The options
 * are the published, actual versions the backend lists for the exam's category and level; the
 * backend re-checks the choice on save. Once the exam leaves DRAFT the link is locked.
 */
export function ExamTemplateDialog({ exam, onClose, onSaved }: ExamTemplateDialogProps) {
  const save = useUpdateExamConfiguration();
  const versions = useUsableTemplateVersions(exam.categoryId, exam.examLevelId);
  const [choice, setChoice] = useState<string>(exam.templateVersion?.versionId ?? NONE);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | null>(null);

  const options = [
    { value: NONE, label: 'No template' },
    ...(versions.data ?? []).map((item) => ({
      value: item.versionId,
      label: `${item.name} · Version ${String(item.version)} (${String(item.totalQuestions)} questions, ${String(item.durationMinutes)} min)`,
    })),
  ];
  const chosen = versions.data?.find((item) => item.versionId === choice) ?? null;
  const unchanged = choice === (exam.templateVersion?.versionId ?? NONE);
  const missingCategory = exam.categoryId === null || exam.examLevelId === null;

  const confirm = () => {
    if (save.isPending || unchanged) return;
    setSaveError(null);
    setFieldError(undefined);
    save.mutate(
      { id: exam.id, input: { templateVersionId: choice === NONE ? null : choice } },
      {
        onSuccess: onSaved,
        onError: (failure) => {
          const apiError = normalizeApiError(failure);
          const issue = apiError.fieldErrors.find((item) => item.field === 'templateVersionId');
          setFieldError(issue?.issue.trim().slice(0, 200) || undefined);
          setSaveError(saveErrorText(apiError));
        },
      },
    );
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      preventClose={save.isPending}
      title="Exam template"
      description={`Exam ${exam.title ?? exam.id}. The exam keeps this exact version even after a newer one is published.`}
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            disabled={unchanged || versions.isPending}
            onClick={confirm}
          >
            Save template
          </Button>
        </>
      }
    >
      {saveError && (
        <Alert status="error" title="Not saved">
          {saveError}
        </Alert>
      )}
      {missingCategory ? (
        <Alert status="warning" title="Category or level not provided">
          The server did not return this exam's category and level, so its template versions cannot
          be listed.
        </Alert>
      ) : versions.isError ? (
        <Alert status="error" title="Template versions could not be loaded">
          {normalizeApiError(versions.error).userMessage}{' '}
          <Button
            variant="secondary"
            loading={versions.isFetching}
            onClick={() => void versions.refetch()}
          >
            Try again
          </Button>
        </Alert>
      ) : (
        <div className={styles.form}>
          <Select
            label="Template version"
            options={options}
            value={choice}
            disabled={versions.isPending || save.isPending}
            error={fieldError}
            helperText={
              versions.isPending
                ? 'Loading published versions…'
                : versions.data.length === 0
                  ? 'No published actual template exists for this exam’s category and level.'
                  : 'Only published, actual templates of this exam’s category and level are listed.'
            }
            onChange={(value) => {
              setChoice(value ?? NONE);
              setFieldError(undefined);
            }}
          />
          {chosen && (
            <DetailsList
              rows={[
                { label: 'Template', value: chosen.name },
                { label: 'Version', value: `Version ${String(chosen.version)} (Published)` },
                { label: 'Sections', value: String(chosen.sectionCount) },
                { label: 'Questions', value: String(chosen.totalQuestions) },
                { label: 'Duration', value: `${String(chosen.durationMinutes)} minutes` },
                {
                  label: 'Exams already using it',
                  value: String(chosen.examCount),
                },
              ]}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

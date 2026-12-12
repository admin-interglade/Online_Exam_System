import { type SyntheticEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileText, Pencil } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { TextInput } from '@/components/inputs/TextInput';
import { useAccess } from '@/hooks/use-access';
import { useExamConfiguration } from '@/hooks/use-exam-configuration';

import { EXAM_CONFIG_MANAGE, EXAM_PARAM } from '../access';
import {
  formatAge,
  loadErrorText,
  practiceLimitText,
  PUBLICATION_STATUS_TEXT,
} from '../category-model';
import { DetailsList } from './DetailsList';
import { ExamEligibilityDialog } from './ExamEligibilityDialog';
import { ExamTemplateDialog } from './ExamTemplateDialog';

import styles from '../StudentCategories.module.css';

/**
 * Opens one exam's configuration by its ID (R20), shows its age range and lets an admin with
 * `exams:manage` change it (R22). The open exam is kept in the URL, so the page can be reloaded
 * or shared.
 */
export function ExamEligibilityPanel() {
  const can = useAccess();
  const [searchParams, setSearchParams] = useSearchParams();
  const examId = searchParams.get(EXAM_PARAM)?.trim() || null;
  const exam = useExamConfiguration(examId);
  const [idText, setIdText] = useState(examId ?? '');
  const [idError, setIdError] = useState<string | undefined>();
  const [editing, setEditing] = useState(false);
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [templateSaved, setTemplateSaved] = useState(false);
  const [saved, setSaved] = useState(false);

  const open = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = idText.trim();
    if (next === '') {
      setIdError('Enter an exam ID.');
      return;
    }
    setSaved(false);
    if (next === examId) void exam.refetch();
    else setSearchParams({ [EXAM_PARAM]: next });
  };

  const failure = exam.isError ? loadErrorText(exam.error) : null;

  return (
    <Card
      as="section"
      title="Exam age eligibility"
      description="Open an exam by its ID to view or change the ages it accepts."
    >
      <div className={styles.panel}>
        <form className={styles.lookup} onSubmit={open} noValidate>
          <TextInput
            className={styles.lookupField}
            label="Exam ID"
            required
            value={idText}
            error={idError}
            maxLength={64}
            autoComplete="off"
            onChange={(event) => {
              setIdText(event.target.value);
              setIdError(undefined);
            }}
          />
          <Button type="submit" variant="secondary" loading={examId !== null && exam.isFetching}>
            Open exam
          </Button>
        </form>

        {saved && (
          <Alert
            status="success"
            title="Saved"
            onDismiss={() => {
              setSaved(false);
            }}
          >
            The server confirmed the new age range. The values below are what it stored.
          </Alert>
        )}

        {examId !== null && exam.isPending && (
          <p role="status" className={styles.note}>
            Loading the exam configuration…
          </p>
        )}

        {failure && (
          <ErrorState
            title={failure.title}
            message={failure.message}
            onRetry={exam.error?.isClientError ? undefined : () => void exam.refetch()}
            retrying={exam.isFetching}
          />
        )}

        {exam.data && !exam.isError && (
          <>
            <DetailsList
              rows={[
                { label: 'Exam', value: exam.data.title ?? exam.data.id },
                {
                  label: 'Exam publication status',
                  value: exam.data.publicationStatus ? (
                    <Badge tone={PUBLICATION_STATUS_TEXT[exam.data.publicationStatus].tone} dot>
                      {PUBLICATION_STATUS_TEXT[exam.data.publicationStatus].label}
                    </Badge>
                  ) : (
                    'Not provided'
                  ),
                },
                { label: 'Minimum age', value: formatAge(exam.data.minAge) },
                { label: 'Maximum age', value: formatAge(exam.data.maxAge) },
                {
                  label: 'Daily practice limit (whole category)',
                  value: practiceLimitText(exam.data),
                },
                {
                  label: 'Exam template',
                  value: exam.data.templateVersion
                    ? `${exam.data.templateVersion.name} · Version ${String(exam.data.templateVersion.version)} (${exam.data.templateVersion.status === 'PUBLISHED' ? 'Published' : exam.data.templateVersion.status})`
                    : 'None',
                },
              ]}
            />
            {templateSaved && (
              <Alert
                status="success"
                title="Template saved"
                onDismiss={() => {
                  setTemplateSaved(false);
                }}
              >
                The server confirmed the exam's template version. The values above are what it
                stored.
              </Alert>
            )}
            {can(EXAM_CONFIG_MANAGE) ? (
              <div className={styles.pair}>
                <Button
                  leadingIcon={<Pencil aria-hidden="true" />}
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  Edit age range
                </Button>
                {exam.data.publicationStatus === 'DRAFT' ? (
                  <Button
                    variant="secondary"
                    leadingIcon={<FileText aria-hidden="true" />}
                    onClick={() => {
                      setChoosingTemplate(true);
                    }}
                  >
                    Choose exam template
                  </Button>
                ) : (
                  <p className={styles.note}>
                    The template version is locked: only a draft exam can change it.
                  </p>
                )}
              </div>
            ) : (
              <p className={styles.note}>You have view-only access to exam configuration.</p>
            )}
          </>
        )}
      </div>

      {choosingTemplate && exam.data && (
        <ExamTemplateDialog
          exam={exam.data}
          onClose={() => {
            setChoosingTemplate(false);
          }}
          onSaved={() => {
            setChoosingTemplate(false);
            setTemplateSaved(true);
          }}
        />
      )}

      {editing && exam.data && (
        <ExamEligibilityDialog
          exam={exam.data}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={() => {
            setEditing(false);
            setSaved(true);
          }}
        />
      )}
    </Card>
  );
}

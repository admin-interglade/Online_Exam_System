import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Modal } from '@/components/modals/Modal';
import { type ExamTemplate } from '@/types/exam-templates';

import {
  formatDateTime,
  formatMinutes,
  NAVIGATION_LABEL,
  passingSummary,
  progressionSummary,
  TYPE_LABEL,
} from '../template-labels';

import styles from '../ExamTemplates.module.css';

export interface PublishDialogProps {
  open: boolean;
  /** The saved draft, as the backend returned it. */
  template: ExamTemplate;
  publishing: boolean;
  /** Why the backend refused the last attempt, if it did. */
  failure: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Confirmation before publishing: what will be published, read from the saved draft. The
 * dialog never announces success; the page shows the status the backend returns.
 */
export function PublishDialog({
  open,
  template,
  publishing,
  failure,
  onConfirm,
  onClose,
}: PublishDialogProps) {
  const validation = template.validation;
  const facts: [string, string][] = [
    ['Template name', template.name],
    ['Exam category', template.category.name],
    ['Exam level', template.level.name],
    ['Template type', TYPE_LABEL[template.templateType]],
    ['Sections', String(template.sections.length)],
    ['Total questions', String(template.totalQuestions)],
    ['Exam duration', formatMinutes(template.durationMinutes)],
    ['Navigation', NAVIGATION_LABEL[template.navigationMode]],
    ['Passing criteria', passingSummary(template)],
    ['Progression', progressionSummary(template)],
    ['Version', String(template.version)],
    [
      'Question bank validation',
      validation
        ? `${validation.status === 'PASSED' ? 'Passed' : 'Failed'}, checked ${formatDateTime(validation.validatedAt)}`
        : 'Not validated',
    ],
  ];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Publish version ${String(template.version)}?`}
      description="A published version is locked. Later changes need a new version."
      preventClose={publishing}
      footer={
        <>
          <Button variant="tertiary" disabled={publishing} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={publishing} onClick={onConfirm}>
            {publishing ? 'Publishing…' : `Publish version ${String(template.version)}`}
          </Button>
        </>
      }
    >
      <div className={styles.column}>
        <dl className={styles.facts}>
          {facts.map(([term, value]) => (
            <div key={term} className={styles.fact}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.muted}>
          The server checks the approved question bank again when you publish. If questions are no
          longer available, the version stays a draft.
        </p>
        {failure !== null && (
          <Alert status="error" title="Not published">
            {failure}
          </Alert>
        )}
      </div>
    </Modal>
  );
}

import { Link } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { type ExamTemplate } from '@/types/exam-templates';

import { EXAM_TEMPLATE_PATHS } from '../access';
import { type Failure } from '../failure-messages';
import { statusLabel } from '../template-labels';

import styles from '../ExamTemplates.module.css';

export interface TemplateNoticesProps {
  template: ExamTemplate | null;
  editable: boolean;
  /** The server state changed under the form; it must be loaded before going on. */
  conflict: boolean;
  failure: Failure | null;
  onLoadLatest: () => void;
}

/** Why the form is read-only, what went wrong last, and how to get back in step with the server. */
export function TemplateNotices({
  template,
  editable,
  conflict,
  failure,
  onLoadLatest,
}: TemplateNoticesProps) {
  const historic = template !== null && template.version !== template.latestVersion;
  const published = template !== null && template.status === 'PUBLISHED';
  return (
    <>
      {failure !== null && (
        <Alert
          status="error"
          title={failure.title}
          action={
            conflict ? (
              <Button variant="link" onClick={onLoadLatest}>
                Load the latest version
              </Button>
            ) : undefined
          }
        >
          {failure.message}
          {failure.details.length > 0 && (
            <ul className={styles.list}>
              {failure.details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {template !== null && historic && (
        <Alert
          status="info"
          title={`You are viewing version ${String(template.version)} (${statusLabel(template.status)}). It is read-only.`}
          action={<Link to={EXAM_TEMPLATE_PATHS.detail(template.id)}>Open the latest version</Link>}
        >
          Version {String(template.latestVersion)} is the latest version of this template.
        </Alert>
      )}
      {template !== null && !historic && published && (
        <Alert
          status="info"
          title={`Version ${String(template.version)} is published and read-only`}
        >
          A published version is locked so that exams using it are not affected. Changes need a new
          version; this version stays exactly as it is.
        </Alert>
      )}
      {template !== null && !historic && !published && !editable && (
        <Alert status="info" title="This version cannot be edited">
          {template.allowedActions.edit
            ? 'Saving a draft is not available yet.'
            : `Its status is ${statusLabel(template.status)}, which does not allow changes.`}
        </Alert>
      )}
    </>
  );
}

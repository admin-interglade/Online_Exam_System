import { Alert } from '@/components/alerts/Alert';
import { type SmsValidation } from '@/types/messaging';

import { placeholderProblems } from '../template-labels';

import styles from '../SmsTemplates.module.css';

/**
 * The backend's check, as it returned it: placeholders and the DLT details. A version with
 * problems cannot be activated.
 */
export function ValidationReport({
  validation,
  subject = 'This version',
}: {
  validation: SmsValidation;
  /** What was checked, e.g. "Version 2" or "The text in the editor". */
  subject?: string;
}) {
  const problems = placeholderProblems(validation);
  const dlt = validation.dltValidation;
  return (
    <div className={styles.column}>
      {problems.length === 0 ? (
        <Alert status="success" title="Placeholders are valid">
          {subject} uses only placeholders this event supports, and every required one.
        </Alert>
      ) : (
        <Alert status="warning" title="Placeholders need attention">
          <p>{subject} cannot be activated until these are fixed:</p>
          <ul className={styles.list}>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Alert>
      )}
      {!dlt.valid ? (
        <Alert status="warning" title="DLT check failed">
          {dlt.message ?? 'The DLT details do not match this template.'} {subject} cannot be
          activated until this is resolved.
        </Alert>
      ) : (
        dlt.message && (
          <Alert status="info" title="DLT">
            {dlt.message}
          </Alert>
        )
      )}
    </div>
  );
}

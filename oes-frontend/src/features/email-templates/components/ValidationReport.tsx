import { Alert } from '@/components/alerts/Alert';
import { type TemplateValidation } from '@/types/email';

import { validationProblems } from '../template-labels';

import styles from '../EmailTemplates.module.css';

/**
 * The backend's placeholder check, as it returned it. Unsupported, malformed and missing
 * required placeholders are listed; a version with problems cannot be activated.
 */
export function ValidationReport({
  validation,
  subject = 'This version',
}: {
  validation: TemplateValidation;
  /** What was checked, e.g. "This version" or "The content in the editor". */
  subject?: string;
}) {
  const problems = validationProblems(validation);
  if (validation.valid && problems.length === 0) {
    return (
      <Alert status="success" title="Placeholders are valid">
        {subject} passed the placeholder check and can be activated.
      </Alert>
    );
  }
  return (
    <Alert status="warning" title="Placeholders need attention">
      <p>{subject} cannot be activated until these are fixed:</p>
      <ul className={styles.list}>
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </Alert>
  );
}

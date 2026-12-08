import { type RefObject } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';

import { focusField } from '../focus-field';
import { type FieldErrors, fieldLabel, orderedErrors } from '../template-model';

import styles from '../ExamTemplates.module.css';

/**
 * Every invalid field in form order. Each entry is a button that takes the administrator to the
 * field, so an error far down a long template is easy to find.
 */
export function ErrorSummary({
  errors,
  summaryRef,
}: {
  errors: FieldErrors;
  summaryRef: RefObject<HTMLDivElement | null>;
}) {
  const entries = orderedErrors(errors);
  if (entries.length === 0) return null;
  return (
    <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
      <Alert
        status="error"
        title={`${String(entries.length)} ${entries.length === 1 ? 'field needs' : 'fields need'} attention`}
      >
        <ul className={styles.list} aria-label="Fields that need attention">
          {entries.map(([path, message]) => (
            <li key={path}>
              <Button
                variant="link"
                onClick={() => {
                  focusField(path);
                }}
              >
                {fieldLabel(path)}
              </Button>
              : {message}
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}

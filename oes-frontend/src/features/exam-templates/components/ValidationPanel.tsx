import { CheckCircle2, CircleX } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { type TemplateValidation } from '@/types/exam-templates';

import { focusField } from '../focus-field';
import { DIFFICULTY_LABEL, formatDateTime } from '../template-labels';
import { isFormField, toFormField } from '../template-model';
import { PendingQuestionsHint } from './PendingQuestionsHint';

import styles from '../ExamTemplates.module.css';

export interface ValidationPanelProps {
  /** The backend's last check of the saved draft, or null when there is none. */
  validation: TemplateValidation | null;
  /** The form has unsaved changes, so the result no longer describes what is on screen. */
  outdated: boolean;
  sectionCount: number;
  /** False for a read-only version: its fields cannot be corrected, so no links are offered. */
  linkFields: boolean;
  /** The template's category and level: short sections show matching questions awaiting review. */
  scope?: { categoryId: string; examLevelId: string } | null;
}

/**
 * The backend's question bank check, shown exactly as returned: overall status, publication
 * eligibility, required / available / missing questions per section, the topic and difficulty
 * combinations that are short, and any other problem. Nothing here is computed in the browser.
 */
export function ValidationPanel({
  validation,
  outdated,
  sectionCount,
  linkFields,
  scope = null,
}: ValidationPanelProps) {
  if (!validation) {
    return (
      <p className={styles.muted}>
        This version has not been validated. Validation checks the saved draft against the approved
        question bank.
      </p>
    );
  }
  const goTo = (field: string | null) => {
    const path = field === null ? null : toFormField(field);
    return linkFields && path !== null && isFormField(path, sectionCount) ? path : null;
  };

  return (
    <div className={styles.column} aria-label="Validation results" role="group">
      {outdated && (
        <Alert status="warning" title="This result is out of date">
          You have changed the form since this check. Save the draft and validate again before
          publishing.
        </Alert>
      )}
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Validation status</dt>
          <dd>
            {validation.status === 'PASSED' ? (
              <Badge tone="success" icon={<CheckCircle2 />}>
                Passed
              </Badge>
            ) : (
              <Badge tone="error" icon={<CircleX />}>
                Failed
              </Badge>
            )}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Eligible for publication</dt>
          <dd>{validation.publishable ? 'Yes' : 'No'}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Checked</dt>
          <dd>{formatDateTime(validation.validatedAt)}</dd>
        </div>
      </dl>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="srOnly">Approved questions per section</caption>
          <thead>
            <tr>
              <th scope="col">Section</th>
              <th scope="col">Required</th>
              <th scope="col">Available</th>
              <th scope="col">Missing</th>
            </tr>
          </thead>
          <tbody>
            {validation.sections.map((section) => {
              const path = goTo(`sections.${String(section.position - 1)}.questionCount`);
              return (
                <tr
                  key={section.position}
                  className={section.missingCount > 0 ? styles.shortRow : undefined}
                >
                  <th scope="row">
                    <span className={styles.stack}>
                      <span>
                        {String(section.position)}. {section.name}
                      </span>
                      {section.shortfalls.map((shortfall, index) => (
                        <span key={index} className={styles.muted}>
                          {shortfall.difficulty === null
                            ? 'Any difficulty'
                            : DIFFICULTY_LABEL[shortfall.difficulty]}
                          {shortfall.topics.length > 0
                            ? `, topics ${shortfall.topics.join(', ')}`
                            : ', any topic'}
                          : needs {String(shortfall.required)}, {String(shortfall.available)}{' '}
                          available, {String(shortfall.missing)} missing
                        </span>
                      ))}
                      {scope !== null &&
                        !outdated &&
                        section.shortfalls.map((shortfall, index) => (
                          <PendingQuestionsHint
                            key={`pending-${String(index)}`}
                            categoryId={scope.categoryId}
                            examLevelId={scope.examLevelId}
                            shortfall={shortfall}
                          />
                        ))}
                      {section.missingCount > 0 && path !== null && (
                        <Button
                          variant="link"
                          onClick={() => {
                            focusField(path);
                          }}
                        >
                          Go to section {String(section.position)}
                        </Button>
                      )}
                    </span>
                  </th>
                  <td>{String(section.requiredCount)}</td>
                  <td>{String(section.availableCount)}</td>
                  <td>
                    {section.missingCount > 0 ? `${String(section.missingCount)} missing` : 'None'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {validation.errors.length > 0 && (
        <Alert status="error" title="Problems to fix before publishing">
          <ul className={styles.list}>
            {validation.errors.map((issue, index) => {
              const path = goTo(issue.field);
              return (
                <li key={index}>
                  {issue.message}{' '}
                  {path !== null && (
                    <Button
                      variant="link"
                      onClick={() => {
                        focusField(path);
                      }}
                    >
                      Go to field
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Alert>
      )}
    </div>
  );
}

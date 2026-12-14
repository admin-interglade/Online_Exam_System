import { CircleCheck, CircleX } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type EligibilityCheck } from '@/types/exam-eligibility';

import { checkHint, checkLabel, checkStatusText } from '../exam-start-model';

import styles from '../ExamStart.module.css';

/**
 * Every eligibility check with an icon AND a text status (never colour alone) and the backend's
 * own message. The browser adds no rules of its own.
 */
export function CheckList({ checks }: { checks: readonly EligibilityCheck[] }) {
  return (
    <ul className={styles.checks} aria-label="Eligibility checks">
      {checks.map((check) => (
        <li
          key={check.key}
          className={`${styles.check} ${check.passed ? styles.passed : styles.failed}`}
          data-check={check.key}
        >
          {check.passed ? (
            <CircleCheck className={styles.checkIcon} aria-hidden="true" />
          ) : (
            <CircleX className={styles.checkIcon} aria-hidden="true" />
          )}
          <div className={styles.checkBody}>
            <div className={styles.checkHead}>
              <span className={styles.checkName}>{checkLabel(check.key)}</span>
              <Badge tone={check.passed ? 'success' : 'error'} dot>
                {checkStatusText(check.passed)}
              </Badge>
            </div>
            <span className={styles.checkMessage}>{check.message}</span>
            {!check.passed && checkHint(check.code) !== null && (
              <span className={styles.checkHint}>{checkHint(check.code)}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

import { Link } from 'react-router';
import { OctagonAlert } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';

import { type RunnerError } from '../runner-model';

import styles from '../ExamRunner.module.css';

interface ResumeBlockedViewProps {
  error: RunnerError;
  /** Present when trying again can help (the other window may be closed by now). */
  onRetry?: () => void;
  retrying?: boolean;
}

/**
 * The server will not let this window continue the exam (resume limit reached, resuming not
 * allowed, or another window is open). No new attempt is created and the clock is not reset;
 * answers cached on this device are kept and are not submitted to a locked attempt.
 */
export function ResumeBlockedView({ error, onRetry, retrying = false }: ResumeBlockedViewProps) {
  const canRetry = onRetry !== undefined && error.code === 'SESSION_ACTIVE_ELSEWHERE';
  return (
    <div className={styles.submitted}>
      <Card>
        <div className={styles.submittedBody} role="alert">
          <OctagonAlert aria-hidden="true" className={styles.blockedIcon} />
          <h1>You cannot continue this exam here</h1>
          <p>{error.message}</p>
          <p className={styles.muted}>
            Your exam time is not paused. Answers already saved on the server are kept.
          </p>
          {error.supportContact ? (
            <p>
              Need help? Contact support: <strong>{error.supportContact}</strong>
            </p>
          ) : null}
          {canRetry ? (
            <Button variant="primary" onClick={onRetry} loading={retrying}>
              Try again
            </Button>
          ) : null}
          <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
        </div>
      </Card>
    </div>
  );
}

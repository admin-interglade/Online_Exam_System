import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { Printer } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useSubmissionReceipt } from '@/hooks/use-exam-runner';
import { isApiError } from '@/services/api/api-error';
import { type ReceiptResultStatus, type SubmissionType } from '@/types/exam-runner';

import { STUDENT_EXAM_RUNNER_PATHS } from '../paths';

import styles from '../ExamRunner.module.css';

/** What the student is told about how it ended. A forced submission stays generic. */
const TYPE_LABELS: Readonly<Record<SubmissionType, string>> = {
  MANUAL: 'Submitted by you',
  TIMEOUT: 'Submitted automatically (time expired)',
  PROCTOR_FORCED: 'Submitted automatically',
};

const RESULT_TEXT: Readonly<Record<ReceiptResultStatus, string>> = {
  PENDING_REVIEW: 'Results will be published after review.',
  PUBLISHED: 'Your result has been published.',
  WITHHELD: 'Your result is not available yet.',
};

/**
 * The submission receipt of a finished attempt: what was recorded and when. It never shows marks
 * or an outcome. "Print" prints only the receipt (the print stylesheet hides everything else).
 */
export function ExamReceiptPage() {
  const { attemptId = '' } = useParams();
  const query = useSubmissionReceipt(attemptId);

  // While this page is open, printing prints the receipt only (see the print rule in global.css).
  useEffect(() => {
    document.body.dataset.printOnly = '';
    return () => {
      delete document.body.dataset.printOnly;
    };
  }, []);

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading your receipt">
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    const running = isApiError(query.error) && query.error.code === 'ATTEMPT_NOT_ACTIVE';
    const missing = isApiError(query.error) && query.error.kind === 'notFound';
    return (
      <div>
        <ErrorState
          title={
            running
              ? 'This exam is still in progress'
              : missing
                ? 'Receipt not found'
                : "We couldn't load your receipt"
          }
          message={
            running
              ? 'The receipt is available after you submit the exam.'
              : missing
                ? 'This attempt does not exist or is not yours.'
                : 'Check your connection and try again.'
          }
          onRetry={running || missing ? undefined : () => void query.refetch()}
          retrying={query.isFetching}
        />
        <p>
          <Link
            to={
              running ? STUDENT_EXAM_RUNNER_PATHS.attempt(attemptId) : STUDENT_EXAM_EVENT_PATHS.list
            }
          >
            {running ? 'Back to the exam' : 'Go to the exam schedule'}
          </Link>
        </p>
      </div>
    );
  }

  const receipt = query.data;
  return (
    <div className={styles.receiptPage}>
      <div data-print-area>
        <Card>
          <div className={styles.submittedBody}>
            <h1>Submission receipt</h1>
            <dl className={styles.detailList}>
              <dt>Receipt number</dt>
              <dd>{receipt.receiptNumber}</dd>
              <dt>Submission ID</dt>
              <dd>{receipt.submissionId}</dd>
              <dt>Attempt ID</dt>
              <dd>{receipt.attemptId}</dd>
              {receipt.studentName ? (
                <>
                  <dt>Student</dt>
                  <dd>{receipt.studentName}</dd>
                </>
              ) : null}
              <dt>Exam</dt>
              <dd>{receipt.examName}</dd>
              {(receipt.levelName ?? receipt.level) ? (
                <>
                  <dt>Level</dt>
                  <dd>{receipt.levelName ?? receipt.level}</dd>
                </>
              ) : null}
              {receipt.examCycle ? (
                <>
                  <dt>Exam cycle</dt>
                  <dd>{receipt.examCycle}</dd>
                </>
              ) : null}
              <dt>Submitted at</dt>
              <dd>{formatStudentDateTime(receipt.submittedAt)}</dd>
              <dt>Submission</dt>
              <dd>{TYPE_LABELS[receipt.submissionType]}</dd>
              <dt>Total questions</dt>
              <dd>{receipt.totalQuestions}</dd>
              <dt>Answered</dt>
              <dd>{receipt.answered}</dd>
              <dt>Unanswered</dt>
              <dd>{receipt.unanswered}</dd>
              <dt>Marked for review</dt>
              <dd>{receipt.markedForReview}</dd>
            </dl>
            <p>{RESULT_TEXT[receipt.resultStatus]}</p>
          </div>
        </Card>
      </div>
      <p className={styles.actions}>
        <Button
          variant="secondary"
          leadingIcon={<Printer aria-hidden="true" />}
          onClick={() => {
            window.print();
          }}
        >
          Print receipt
        </Button>
        <Link to={STUDENT_EXAM_RUNNER_PATHS.result(attemptId)}>View result</Link>
        <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
      </p>
    </div>
  );
}

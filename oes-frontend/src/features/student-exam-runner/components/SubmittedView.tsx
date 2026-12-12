import { Link } from 'react-router';
import { CircleCheck } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { formatStudentDateTime } from '@/features/student-exam-events/student-event-model';
import { useSubmissionReceipt } from '@/hooks/use-exam-runner';

import { STUDENT_EXAM_RUNNER_PATHS } from '../paths';
import { SUBMISSION_MESSAGES } from '../runner-model';
import { type FinishedAttempt } from '../use-exam-controller';

import styles from '../ExamRunner.module.css';

/**
 * Shown after the attempt is over, however it ended (manual, time, proctoring). Details the
 * submit response did not carry (a submission made by the server) come from the receipt. No
 * marks, no violation details, and no way back into the exam.
 */
export function SubmittedView({
  attemptId,
  examName,
  finished,
}: {
  attemptId: string;
  examName: string;
  finished: FinishedAttempt;
}) {
  const receipt = useSubmissionReceipt(attemptId).data;
  const submissionType = receipt?.submissionType ?? finished.submissionType;
  const submissionId = receipt?.submissionId ?? finished.submissionId;
  const receiptNumber = receipt?.receiptNumber ?? finished.receiptNumber;
  const submittedAt = receipt?.submittedAt ?? finished.submittedAt;
  const counts = receipt
    ? {
        answered: receipt.answered,
        unanswered: receipt.unanswered,
        marked: receipt.markedForReview,
      }
    : finished.counts;

  return (
    <div className={styles.submitted}>
      <Card>
        <div className={styles.submittedBody}>
          <CircleCheck aria-hidden="true" className={styles.submittedIcon} />
          <h1>Exam submitted successfully</h1>
          <p>{SUBMISSION_MESSAGES[submissionType]}</p>
          <dl className={styles.detailList}>
            <dt>Exam</dt>
            <dd>{receipt?.examName ?? examName}</dd>
            {submissionId ? (
              <>
                <dt>Submission ID</dt>
                <dd>{submissionId}</dd>
              </>
            ) : null}
            {receiptNumber ? (
              <>
                <dt>Receipt number</dt>
                <dd>{receiptNumber}</dd>
              </>
            ) : null}
            {submittedAt ? (
              <>
                <dt>Submitted at</dt>
                <dd>{formatStudentDateTime(submittedAt)}</dd>
              </>
            ) : null}
            {counts ? (
              <>
                <dt>Answered</dt>
                <dd>{counts.answered}</dd>
                <dt>Unanswered</dt>
                <dd>{counts.unanswered}</dd>
                <dt>Marked for review</dt>
                <dd>{counts.marked}</dd>
              </>
            ) : null}
          </dl>
          <p>Results will be published after review.</p>
          <p className={styles.actions}>
            <Link to={STUDENT_EXAM_RUNNER_PATHS.receipt(attemptId)}>View receipt</Link>
            <Link to={STUDENT_EXAM_RUNNER_PATHS.result(attemptId)}>View result</Link>
            <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
          </p>
        </div>
      </Card>
    </div>
  );
}

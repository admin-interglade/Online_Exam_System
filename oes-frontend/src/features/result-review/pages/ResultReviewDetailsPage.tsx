import { type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Ban, CheckCircle2, PauseCircle } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useNotify } from '@/hooks/use-notify';
import { useAttemptReview } from '@/hooks/use-result-review';
import { normalizeApiError } from '@/services/api/api-error';
import { type AttemptReview, type ReviewDecision } from '@/types/result-review';

import { RESULT_REVIEW_MANAGE } from '../access';
import { ProctoringFlagsPanel } from '../components/ProctoringFlagsPanel';
import { ReviewDecisionDialog } from '../components/ReviewDecisionDialog';
import { RESULT_REVIEW_PATHS } from '../paths';
import {
  DECISION_LABELS,
  DECISION_PAST,
  describeFailure,
  formatPercent,
  formatScore,
  formatWhen,
  QUALIFICATION_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_TONES,
} from '../review-model';

import styles from '../ResultReview.module.css';

const DECISION_ICONS: Record<ReviewDecision, typeof CheckCircle2> = {
  APPROVE: CheckCircle2,
  WITHHOLD: PauseCircle,
  DISQUALIFY: Ban,
};

/**
 * Admin → Exam attempt → Result review (screen C): the result, its proctoring flags and review
 * history, and the decisions the server currently allows.
 */
export function ResultReviewDetailsPage() {
  const { attemptId = '' } = useParams();
  const can = useAccess();
  const manage = can(RESULT_REVIEW_MANAGE);
  const notify = useNotify();
  const review = useAttemptReview(attemptId);
  const [decision, setDecision] = useState<ReviewDecision | null>(null);

  if (review.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="calc(var(--size-control-lg) * 2)" />
        <Skeleton height="calc(var(--size-control-lg) * 6)" />
      </div>
    );
  }
  if (review.isError) {
    const failure = describeFailure(review.error, 'load');
    return (
      <div className={styles.page}>
        <ErrorState
          title={failure.title}
          message={failure.message}
          retrying={review.isFetching}
          onRetry={
            normalizeApiError(review.error).isClientError ? undefined : () => void review.refetch()
          }
        />
      </div>
    );
  }

  const data = review.data;

  return (
    <div className={styles.page}>
      <Link className={styles.back} to={RESULT_REVIEW_PATHS.review(data.exam.examId)}>
        <ArrowLeft aria-hidden="true" /> Result review
      </Link>
      <PageHeader
        title={data.student.name}
        description={`${data.exam.title} · ${data.exam.levelName} · attempt ${String(data.attempt.attemptNumber)}`}
      />
      <div className={styles.row}>
        <span className={styles.muted}>Review status:</span>
        <Badge tone={REVIEW_STATUS_TONES[data.reviewStatus]}>
          {REVIEW_STATUS_LABELS[data.reviewStatus]}
        </Badge>
      </div>

      <DecisionActions
        data={data}
        manage={manage}
        busy={review.isFetching}
        onChoose={setDecision}
      />

      <div className={styles.split}>
        <Card as="section" title="Student and attempt" aria-label="Student and attempt">
          <dl className={styles.facts}>
            <Fact label="Email">{data.student.email ?? '—'}</Fact>
            <Fact label="School">{data.student.schoolName ?? '—'}</Fact>
            <Fact label="Category">{data.student.category ?? '—'}</Fact>
            <Fact label="Attempt status">{data.attempt.status}</Fact>
            <Fact label="Started">{formatWhen(data.attempt.startedAt)}</Fact>
            <Fact label="Submitted">{formatWhen(data.attempt.submittedAt)}</Fact>
            <Fact label="Submission">{data.attempt.submissionType ?? '—'}</Fact>
          </dl>
        </Card>
        <ResultCard data={data} />
      </div>

      <ProctoringFlagsPanel attemptId={data.attemptId} proctoring={data.proctoring} />

      <Card as="section" title="Review history" aria-label="Review history">
        {data.history.length === 0 ? (
          <p className={styles.muted}>No decision has been recorded yet.</p>
        ) : (
          <ol className={styles.history}>
            {data.history.map((entry) => (
              <li key={entry.reviewId}>
                <span className={styles.row}>
                  <strong>{DECISION_LABELS[entry.decision]}</strong>
                  <span className={styles.muted}>
                    by {entry.reviewerName ?? 'an administrator'} · {formatWhen(entry.createdAt)}
                  </span>
                </span>
                {entry.reason && <span className={styles.reason}>{entry.reason}</span>}
              </li>
            ))}
          </ol>
        )}
      </Card>

      <ReviewDecisionDialog
        attemptId={data.attemptId}
        studentName={data.student.name}
        decision={decision}
        onClose={() => setDecision(null)}
        onDone={(result) => {
          setDecision(null);
          notify.success(
            `Result ${DECISION_PAST[result.decision]}.${result.rankingRecalculationQueued ? ' Rankings are being recalculated.' : ''}`,
          );
        }}
      />
    </div>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function DecisionActions({
  data,
  manage,
  busy,
  onChoose,
}: {
  readonly data: AttemptReview;
  readonly manage: boolean;
  readonly busy: boolean;
  readonly onChoose: (decision: ReviewDecision) => void;
}) {
  if (data.evaluationStatus !== 'COMPLETED' || !data.result) {
    return (
      <Alert status="info" title="Not evaluated yet">
        Decisions can be recorded once evaluation of this attempt has finished.
      </Alert>
    );
  }
  if (data.reviewStatus === 'PUBLISHED') {
    return (
      <Alert status="success" title="Published">
        This result is published. It can no longer be changed here.
      </Alert>
    );
  }
  if (!manage) {
    return (
      <p className={styles.muted}>
        You can view this review. Recording decisions needs the results publishing permission.
      </p>
    );
  }
  if (data.allowedDecisions.length === 0) {
    return <p className={styles.muted}>No further decision is possible for this result.</p>;
  }
  return (
    <div className={styles.actions} role="group" aria-label="Review decision">
      {data.allowedDecisions.map((decision) => {
        const Icon = DECISION_ICONS[decision];
        return (
          <Button
            key={decision}
            variant={
              decision === 'APPROVE'
                ? 'primary'
                : decision === 'DISQUALIFY'
                  ? 'danger'
                  : 'secondary'
            }
            leadingIcon={<Icon aria-hidden="true" />}
            disabled={busy}
            onClick={() => onChoose(decision)}
          >
            {DECISION_LABELS[decision]}
          </Button>
        );
      })}
    </div>
  );
}

function ResultCard({ data }: { readonly data: AttemptReview }) {
  const result = data.result;
  return (
    <Card as="section" title="Result" aria-label="Result">
      {!result ? (
        <EmptyState
          title={data.evaluationStatus === 'FAILED' ? 'Evaluation failed' : 'Not evaluated yet'}
          description={
            data.evaluationStatus === 'FAILED'
              ? 'Retry the evaluation from the evaluation screen.'
              : 'The result appears here once evaluation has finished.'
          }
        />
      ) : (
        <div className={styles.column}>
          <dl className={styles.facts}>
            <Fact label="Score">
              {formatScore(result.score)} / {formatScore(result.maximumMarks)}
            </Fact>
            <Fact label="Percentage">{formatPercent(result.percentage)}</Fact>
            <Fact label="Result">{result.result === 'PASS' ? 'Pass' : 'Fail'}</Fact>
            <Fact label="Qualification">{QUALIFICATION_LABELS[result.qualificationStatus]}</Fact>
            <Fact label="Evaluated">{formatWhen(result.evaluatedAt)}</Fact>
            <Fact label="Published">{formatWhen(result.publishedAt)}</Fact>
          </dl>
          {result.sections.length > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className={styles.visuallyHidden}>Section scores</caption>
                <thead>
                  <tr>
                    <th scope="col">Section</th>
                    <th scope="col" className={styles.end}>
                      Score
                    </th>
                    <th scope="col" className={styles.end}>
                      %
                    </th>
                    <th scope="col" className={styles.end}>
                      Correct / wrong / blank
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.sections.map((section) => (
                    <tr key={section.position}>
                      <td>{section.name}</td>
                      <td className={styles.end}>
                        {formatScore(section.score)} / {formatScore(section.maximumMarks)}
                      </td>
                      <td className={styles.end}>{formatPercent(section.percentage)}</td>
                      <td className={styles.end}>
                        {section.correct} / {section.incorrect} / {section.unanswered}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { ListChecks, RotateCcw } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { usePracticeResult, usePracticeReview } from '@/hooks/use-practice-test';

import { ReviewList } from '../components/ReviewList';
import { PRACTICE_PATH, practiceRunPath } from '../paths';
import { formatDuration, loadFailureText } from '../practice-model';

import styles from '../PracticeTest.module.css';

/**
 * The scorecard of a finished practice test, then (on request) the answer review with correct
 * answers and explanations. Both are only available once the attempt is completed.
 */
export function PracticeResultPage() {
  const { attemptId = '' } = useParams();
  const result = usePracticeResult(attemptId);
  const [showReview, setShowReview] = useState(false);
  const review = usePracticeReview(attemptId, showReview);

  if (result.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your result">
        <PageHeader title="Practice result" />
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (result.isError) {
    // 409: the test is not finished; send the student back into it.
    if (result.error.kind === 'conflict') {
      return <Navigate to={practiceRunPath(attemptId)} replace />;
    }
    const text = loadFailureText(result.error, 'result');
    return (
      <div className={styles.page}>
        <PageHeader title="Practice result" />
        <ErrorState
          title={text.title}
          message={text.message}
          onRetry={result.error.isClientError ? undefined : () => void result.refetch()}
          retrying={result.isFetching}
        />
        <Link to={PRACTICE_PATH}>Back to Practice test</Link>
      </div>
    );
  }

  const data = result.data;
  const percent = Number.isInteger(data.scorePercentage)
    ? String(data.scorePercentage)
    : data.scorePercentage.toFixed(1);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Practice result"
        description="Practice results are for learning. They do not count toward exam rankings."
      />
      {data.autoSubmitted && (
        <Alert status="info" title="Submitted automatically">
          The time ran out, so your test was submitted for you. Questions you had not answered count
          as missed.
        </Alert>
      )}

      <Card as="section" title="Your scorecard">
        <div className={styles.stack}>
          <p className={styles.score}>
            <span className={styles.scoreValue}>{percent}%</span>
            <span>
              {data.correctCount} of {data.totalQuestions} correct
            </span>
          </p>
          <dl className={styles.stats}>
            <div className={styles.stat}>
              <dt>Correct</dt>
              <dd>{data.correctCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Incorrect</dt>
              <dd>{data.incorrectCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Skipped</dt>
              <dd>{data.skippedCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Not answered</dt>
              <dd>{data.unansweredCount}</dd>
            </div>
            <div className={styles.stat}>
              <dt>Time taken</dt>
              <dd>{formatDuration(data.timeTakenSeconds)}</dd>
            </div>
          </dl>
        </div>
      </Card>

      <div className={styles.actions}>
        {!showReview && (
          <Button
            leadingIcon={<ListChecks aria-hidden="true" />}
            onClick={() => {
              setShowReview(true);
            }}
          >
            Review answers
          </Button>
        )}
        <Link to={PRACTICE_PATH}>
          <RotateCcw aria-hidden="true" /> Practice again
        </Link>
        <Link to={ROUTES.DASHBOARD}>Back to dashboard</Link>
      </div>

      {showReview && (
        <section aria-labelledby="review-heading" className={styles.stack}>
          <h2 id="review-heading">Review your answers</h2>
          {review.isPending && (
            <p role="status" className={styles.note}>
              Loading the review…
            </p>
          )}
          {review.isError && (
            <ErrorState
              title="The review could not be loaded"
              message={review.error.userMessage}
              onRetry={review.error.isClientError ? undefined : () => void review.refetch()}
              retrying={review.isFetching}
            />
          )}
          {review.data && <ReviewList items={review.data.items} />}
        </section>
      )}
    </div>
  );
}

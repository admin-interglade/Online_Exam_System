import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Play } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useBeginPracticeAttempt, usePracticeAttempt } from '@/hooks/use-practice-test';
import { normalizeApiError } from '@/services/api/api-error';

import { FactList } from '../components/FactList';
import { formatDuration, loadFailureText } from '../practice-model';
import { usePracticePaths } from '../use-practice-paths';

import styles from '../PracticeTest.module.css';

/**
 * Instructions before the paper. The timer does not start until Begin Paper: the backend starts
 * its own clock then and the runner follows it.
 */
export function PracticeInstructionsPage() {
  const { attemptId = '' } = useParams();
  const paths = usePracticePaths();
  const navigate = useNavigate();
  const attempt = usePracticeAttempt(attemptId);
  const begin = useBeginPracticeAttempt(attemptId);

  const back = (
    <Link to={paths.home} className={styles.note}>
      <ArrowLeft aria-hidden="true" /> Back to Practice test
    </Link>
  );

  if (attempt.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading the instructions">
        <PageHeader title="Practice test instructions" />
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (attempt.isError) {
    const text = loadFailureText(attempt.error, 'practice test', paths.isPublic);
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test instructions" breadcrumbs={back} />
        <ErrorState
          title={text.title}
          message={text.message}
          onRetry={attempt.error.isClientError ? undefined : () => void attempt.refetch()}
          retrying={attempt.isFetching}
        />
      </div>
    );
  }

  const data = attempt.data;
  if (data.status === 'IN_PROGRESS') return <Navigate to={paths.run(attemptId)} replace />;
  if (data.status === 'COMPLETED') return <Navigate to={paths.result(attemptId)} replace />;
  if (data.status === 'EXPIRED') {
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test instructions" breadcrumbs={back} />
        <Alert status="warning" title="This practice test has expired">
          Start a new practice test from the Practice test page.
        </Alert>
      </div>
    );
  }

  const beginPaper = () => {
    if (begin.isPending) return;
    begin.mutate(undefined, {
      onSuccess: () => {
        void navigate(paths.run(attemptId), { replace: true });
      },
      onError: (error) => {
        // Already begun or finished elsewhere: the runner and result pages sort out where to go.
        if (normalizeApiError(error).kind === 'conflict') {
          void navigate(paths.run(attemptId), { replace: true });
        }
      },
    });
  };

  const failure = begin.isError ? normalizeApiError(begin.error) : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Practice test instructions"
        description="Read these before you begin. The timer starts when you choose Begin Paper."
        breadcrumbs={back}
      />
      {failure && failure.kind !== 'conflict' && (
        <Alert status="error" title="The paper could not be started">
          {failure.userMessage}
        </Alert>
      )}
      <Card as="section" title="Your paper">
        <FactList
          rows={[
            { label: 'Questions', value: data.totalQuestions },
            { label: 'Total time', value: formatDuration(data.durationSeconds) },
            {
              label: 'Time for each question',
              value: formatDuration(data.timePerQuestionSeconds),
            },
          ]}
        />
      </Card>
      <Card as="section" title="How it works">
        <ul className={styles.list}>
          <li>You see one question at a time.</li>
          <li>
            Choose an answer and submit it, or skip the question. When the question timer runs out
            the question is skipped and the next one appears.
          </li>
          <li>You cannot go back to a question you have already answered or skipped.</li>
          <li>The test is submitted after the last question, or when the total time ends.</li>
          <li>If your page reloads or your connection drops, reopen the test to carry on.</li>
          <li>
            Correct answers and explanations are shown after you finish. Practice results do not
            count toward exam rankings.
          </li>
        </ul>
      </Card>
      <div className={styles.actions}>
        <Button
          size="lg"
          leadingIcon={<Play aria-hidden="true" />}
          loading={begin.isPending}
          onClick={beginPaper}
        >
          Begin Paper
        </Button>
      </div>
    </div>
  );
}

import { useCallback, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';

import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  usePracticeAttempt,
  useSubmitPracticeAnswer,
  useSubmitPracticeAttempt,
} from '@/hooks/use-practice-test';
import { normalizeApiError } from '@/services/api/api-error';
import { type AnswerInput } from '@/types/practice-test';

import { QuestionRunner } from '../components/QuestionRunner';
import { loadFailureText } from '../practice-model';
import { usePracticePaths } from '../use-practice-paths';

import styles from '../PracticeTest.module.css';

/**
 * The exam runner screen. It always starts from the server's copy of the attempt, so opening it
 * again after a reload resumes at the right question with the server's remaining time.
 */
export function PracticeRunnerPage() {
  const { attemptId = '' } = useParams();
  const paths = usePracticePaths();
  const navigate = useNavigate();
  const attempt = usePracticeAttempt(attemptId);
  const answer = useSubmitPracticeAnswer(attemptId);
  const submit = useSubmitPracticeAttempt(attemptId);
  const [version, setVersion] = useState(0);
  const { mutateAsync: saveAnswerRequest } = answer;
  const { mutateAsync: submitRequest } = submit;
  const { refetch } = attempt;

  const saveAnswer = useCallback(
    (input: AnswerInput) => saveAnswerRequest(input),
    [saveAnswerRequest],
  );

  const finish = useCallback(async () => {
    try {
      await submitRequest();
    } catch (error) {
      // 409: it was already finished (for example by the time limit). Show the result anyway.
      if (normalizeApiError(error).kind !== 'conflict') throw error;
    }
    await navigate(paths.result(attemptId), { replace: true });
  }, [attemptId, navigate, paths, submitRequest]);

  const resync = useCallback(() => {
    void refetch().then(() => {
      setVersion((current) => current + 1);
    });
  }, [refetch]);

  if (attempt.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your test">
        <PageHeader title="Practice test" />
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (attempt.isError) {
    const text = loadFailureText(attempt.error, 'practice test', paths.isPublic);
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test" />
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
  if (data.status === 'CREATED') {
    return <Navigate to={paths.instructions(attemptId)} replace />;
  }
  if (data.status !== 'IN_PROGRESS') {
    return <Navigate to={paths.result(attemptId)} replace />;
  }
  if (!data.questions) {
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test" />
        <ErrorState
          title="The questions could not be loaded"
          message="Reload the page to carry on with your test."
          onRetry={() => void attempt.refetch()}
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Practice test" />
      <QuestionRunner
        key={version}
        attempt={data}
        questions={data.questions}
        saveAnswer={saveAnswer}
        finish={finish}
        resync={resync}
      />
    </div>
  );
}

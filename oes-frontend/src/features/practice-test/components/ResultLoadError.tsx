import { Link } from 'react-router';

import { ErrorState } from '@/components/feedback/ErrorState';
import { type ApiError } from '@/services/api/api-error';

import { type PracticePaths } from '../paths';
import { loadFailureText, notSubmittedText } from '../practice-model';

import styles from '../PracticeTest.module.css';

export interface ResultLoadErrorProps {
  error: ApiError;
  what: 'result' | 'review';
  attemptId: string;
  paths: PracticePaths;
  onRetry: () => void;
  retrying: boolean;
}

/**
 * Why a scorecard or review could not be shown. A 409 means the attempt is not submitted yet:
 * no score or answer is shown, only where to continue. Retry is offered for network and server
 * failures only; a 4xx will not change by asking again.
 */
export function ResultLoadError({
  error,
  what,
  attemptId,
  paths,
  onRetry,
  retrying,
}: ResultLoadErrorProps) {
  const text =
    error.kind === 'conflict'
      ? notSubmittedText(what)
      : loadFailureText(error, what, paths.isPublic);
  return (
    <>
      <ErrorState
        title={text.title}
        message={text.message}
        onRetry={error.isClientError ? undefined : onRetry}
        retrying={retrying}
      />
      <div className={styles.actions}>
        {error.kind === 'conflict' && (
          <Link to={paths.instructions(attemptId)}>Continue the practice test</Link>
        )}
        <Link to={paths.home}>Back to Practice test</Link>
      </div>
    </>
  );
}

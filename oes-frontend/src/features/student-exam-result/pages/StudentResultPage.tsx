import { Link, useParams } from 'react-router';

import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useResultSections, useStudentResult } from '@/hooks/use-exam-evaluation';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentResult } from '@/types/exam-evaluation';

import { QualificationStatus } from '../components/QualificationStatus';
import { ResultNotPublished } from '../components/ResultNotPublished';
import { ResultSummary } from '../components/ResultSummary';
import { ScorecardDownload } from '../components/ScorecardDownload';
import { SectionAnalysis } from '../components/SectionAnalysis';
import { STUDENT_EXAM_RESULT_PATHS, STUDENT_EXAM_RUNNER_PATHS } from '../paths';
import { type ResultFailure, resultFailure } from '../result-model';

import styles from '../StudentResult.module.css';

const FAILURE_TEXT: Readonly<
  Record<Exclude<ResultFailure, 'NOT_PUBLISHED'>, { title: string; message: string }>
> = {
  IN_PROGRESS: {
    title: 'This exam is still in progress',
    message: 'Your result is available after you submit the exam and it is published.',
  },
  NOT_FOUND: {
    title: 'Result not found',
    message: 'This attempt does not exist or is not yours.',
  },
  SIGNED_OUT: {
    title: 'Please sign in again',
    message: 'Your session has ended. Sign in to see your result.',
  },
  FORBIDDEN: {
    title: 'You cannot open this result',
    message: 'Only the student who took the exam can see its result.',
  },
  OTHER: {
    title: "We couldn't load your result",
    message: 'Check your connection and try again.',
  },
};

function PublishedResult({ attemptId, result }: { attemptId: string; result: StudentResult }) {
  // Sections come with the result; only a response without them reads the lazy endpoint.
  const lazy = useResultSections(attemptId, result.sections === null);
  const sections = result.sections ?? lazy.data ?? [];
  return (
    <>
      <ResultSummary
        result={result}
        actions={<ScorecardDownload attemptId={attemptId} available={result.download.available} />}
      />
      <SectionAnalysis
        sections={sections}
        loading={result.sections === null && lazy.isPending}
        failed={result.sections === null && lazy.isError}
        onRetry={() => void lazy.refetch()}
        retrying={lazy.isFetching}
      />
      <QualificationStatus qualification={result.qualification} />
    </>
  );
}

/**
 * Student Dashboard → My Results → View Result: the student's officially published result. Before
 * publication only "not published yet" is shown; no value is ever computed or stored here.
 */
export function StudentResultPage() {
  const { attemptId = '' } = useParams();
  const query = useStudentResult(attemptId);

  if (query.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your result">
        <Skeleton variant="block" height="var(--space-24)" />
        <Skeleton variant="block" height="var(--space-16)" />
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }

  if (query.isError) {
    const failure = resultFailure(normalizeApiError(query.error));
    if (failure === 'NOT_PUBLISHED') {
      return (
        <div className={styles.page}>
          <ResultNotPublished
            onCheckAgain={() => void query.refetch()}
            checking={query.isFetching}
          />
        </div>
      );
    }
    const text = FAILURE_TEXT[failure];
    return (
      <div className={styles.page}>
        <ErrorState
          title={text.title}
          message={text.message}
          onRetry={failure === 'OTHER' ? () => void query.refetch() : undefined}
          retrying={query.isFetching}
        />
        <p className={styles.actions}>
          {failure === 'IN_PROGRESS' ? (
            <Link to={STUDENT_EXAM_RUNNER_PATHS.attempt(attemptId)}>Back to the exam</Link>
          ) : null}
          <Link to={STUDENT_EXAM_RESULT_PATHS.dashboard}>Back to Dashboard</Link>
        </p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PublishedResult attemptId={attemptId} result={query.data} />
      <p className={styles.actions}>
        <Link to={STUDENT_EXAM_RUNNER_PATHS.receipt(attemptId)}>View receipt</Link>
        <Link to={STUDENT_EXAM_RESULT_PATHS.dashboard}>Back to Dashboard</Link>
      </p>
    </div>
  );
}

import { useEffect } from 'react';
import { Link, useParams } from 'react-router';

import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { AppErrorBoundary } from '@/error-tracking/error-boundary';
import { clearExamErrorContext, setExamErrorContext } from '@/error-tracking/error-context';
import { STUDENT_EXAM_EVENT_PATHS } from '@/features/student-exam-events/access';
import { useExamAttempt, useExamResume } from '@/hooks/use-exam-runner';
import { isApiError } from '@/services/api/api-error';

import { ExamRunner } from '../components/ExamRunner';
import { ResumeBlockedView } from '../components/ResumeBlockedView';
import { mapRunnerError } from '../runner-model';

/**
 * Opens this window's exam session (`POST /resume`), then loads the attempt from the server (also
 * the recovery after a reload or a crash) and runs the exam. A finished attempt skips the resume
 * check: the server then answers with the submitted state.
 */
/** The exam screen inside its own error boundary: a crash here keeps the shell and shows a safe fallback. */
export function ExamRunnerPage() {
  return (
    <AppErrorBoundary scope="exam">
      <ExamRunnerContent />
    </AppErrorBoundary>
  );
}

function ExamRunnerContent() {
  const { attemptId = '' } = useParams();
  const resume = useExamResume(attemptId);
  const resumeError = resume.isError ? mapRunnerError(resume.error) : null;
  const sessionReady = resume.isSuccess || resumeError?.kind === 'finished';
  const query = useExamAttempt(attemptId, sessionReady);
  const examId = query.data?.examId;
  const examLevel = query.data?.level ?? undefined;

  // Safe exam ids for error reports (never questions or answers); cleared when the screen closes.
  useEffect(() => {
    setExamErrorContext({ attemptId, examId, examLevel, examState: 'IN_PROGRESS' });
    return clearExamErrorContext;
  }, [attemptId, examId, examLevel]);

  if (resumeError?.kind === 'resumeBlocked') {
    return (
      <ResumeBlockedView
        error={resumeError}
        onRetry={() => void resume.refetch()}
        retrying={resume.isFetching}
      />
    );
  }
  if (resume.isError && !sessionReady) {
    const missing = resumeError?.kind === 'missing';
    return (
      <div>
        <ErrorState
          title={missing ? 'Exam attempt not found' : "We couldn't open your exam"}
          message={
            missing
              ? 'This attempt does not exist or is not yours.'
              : 'Check your connection and try again. Your saved answers are safe.'
          }
          onRetry={missing ? undefined : () => void resume.refetch()}
          retrying={resume.isFetching}
        />
        <p>
          <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
        </p>
      </div>
    );
  }
  if (resume.isPending || !sessionReady || query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading your exam">
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }
  if (query.isError) {
    const missing = isApiError(query.error) && query.error.kind === 'notFound';
    const replaced = mapRunnerError(query.error).kind === 'sessionReplaced';
    return (
      <div>
        <ErrorState
          title={missing ? 'Exam attempt not found' : "We couldn't load your exam"}
          message={
            missing
              ? 'This attempt does not exist or is not yours.'
              : replaced
                ? 'This exam is open in another window. Close it or reload this page to continue here.'
                : 'Check your connection and try again. Your saved answers are safe.'
          }
          onRetry={missing ? undefined : () => void query.refetch()}
          retrying={query.isFetching}
        />
        <p>
          <Link to={STUDENT_EXAM_EVENT_PATHS.list}>Go to the exam schedule</Link>
        </p>
      </div>
    );
  }

  return (
    <ExamRunner
      key={query.data.attemptId}
      initial={query.data}
      reload={async () => {
        const result = await query.refetch({ throwOnError: true });
        return result.data ?? query.data;
      }}
    />
  );
}

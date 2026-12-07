import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { LogIn, Play, RotateCcw } from 'lucide-react';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useCreatePracticeAttempt, usePracticeInfo } from '@/hooks/use-practice-test';
import { normalizeApiError } from '@/services/api/api-error';
import { type PracticeInfo } from '@/types/practice-test';

import { FactList } from '../components/FactList';
import { practiceInstructionsPath, practiceRunPath, PUBLIC_PRACTICE_PATH } from '../paths';
import {
  blockedMessage,
  type FailureText,
  formatDuration,
  formatResetTime,
  loadFailureText,
  startFailureText,
} from '../practice-model';

import styles from '../PracticeTest.module.css';

function Allowance({ info }: { info: PracticeInfo }) {
  if (info.dailyLimit === null || info.attemptsUsedToday === null) return null;
  const label = `${String(info.attemptsUsedToday)} of ${String(info.dailyLimit)} practice tests used today`;
  return (
    <Card as="section" title="Today's practice allowance">
      <div className={styles.stack}>
        <FactList
          rows={[
            { label: 'Daily limit', value: info.dailyLimit },
            { label: 'Used today', value: info.attemptsUsedToday },
            {
              label: 'Remaining today',
              value: (
                <Badge tone={info.remainingAttempts === 0 ? 'warning' : 'success'} dot>
                  {info.remainingAttempts ?? 0} left
                </Badge>
              ),
            },
            ...(info.resetAt
              ? [{ label: 'Resets', value: formatResetTime(info.resetAt, info.timeZone) }]
              : []),
          ]}
        />
        <progress
          className={styles.meter}
          max={Math.max(info.dailyLimit, 1)}
          value={Math.min(info.attemptsUsedToday, Math.max(info.dailyLimit, 1))}
          aria-label={label}
        />
      </div>
    </Card>
  );
}

/**
 * The Practice Test page for visitors and students. It shows the configuration and the
 * student's allowance exactly as the API reports them, and Start is only offered when the
 * backend says it can. The backend decides again when the attempt is created.
 */
export function PracticeTestPage() {
  const navigate = useNavigate();
  const info = usePracticeInfo(null);
  const create = useCreatePracticeAttempt();
  const [failure, setFailure] = useState<FailureText | null>(null);

  if (info.isPending) {
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test" description="Loading the practice test…" />
        <div aria-busy="true" aria-label="Loading the practice test">
          <Skeleton height="var(--size-dashboard-hero-min)" />
        </div>
      </div>
    );
  }

  if (info.isError) {
    const text = loadFailureText(info.error, 'practice test');
    return (
      <div className={styles.page}>
        <PageHeader title="Practice test" />
        <ErrorState
          title={text.title}
          message={text.message}
          onRetry={info.error.isClientError ? undefined : () => void info.refetch()}
          retrying={info.isFetching}
        />
      </div>
    );
  }

  const data = info.data;
  const blocked = blockedMessage(data);
  const isVisitor = data.audience === 'VISITOR';

  const start = () => {
    if (create.isPending) return;
    setFailure(null);
    create.mutate(data.categoryId, {
      onSuccess: (attempt) => {
        void navigate(
          attempt.status === 'IN_PROGRESS'
            ? practiceRunPath(attempt.attemptId)
            : practiceInstructionsPath(attempt.attemptId),
        );
      },
      onError: (error) => {
        setFailure(startFailureText(normalizeApiError(error), data.timeZone));
      },
    });
  };

  const signInState: LoginRedirectState = { from: PUBLIC_PRACTICE_PATH };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Practice test"
        description="Try a timed set of questions before your big challenge. Practice does not affect your exam ranking."
      />

      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      {blocked && !isVisitor && !data.activeAttemptId && (
        <Alert status="warning" title="You cannot start a practice test right now">
          {blocked}
        </Alert>
      )}

      <div className={styles.grid}>
        <Card as="section" title="About this practice test">
          <FactList
            rows={[
              ...(data.categoryName ? [{ label: 'Category', value: data.categoryName }] : []),
              { label: 'Questions', value: data.totalQuestions },
              { label: 'Total time', value: formatDuration(data.durationSeconds) },
              {
                label: 'Time for each question',
                value: formatDuration(data.timePerQuestionSeconds),
              },
              { label: 'Proctoring', value: data.proctoringEnabled ? 'On' : 'Off' },
            ]}
          />
        </Card>
        {!isVisitor && <Allowance info={data} />}
      </div>

      <div className={styles.actions}>
        {isVisitor && data.startBlockedReason === 'STUDENT_ACCOUNT_REQUIRED' ? null : isVisitor ? (
          <>
            <Button
              size="lg"
              leadingIcon={<LogIn aria-hidden="true" />}
              onClick={() => {
                void navigate(ROUTES.LOGIN, { state: signInState });
              }}
            >
              Sign in to start
            </Button>
            <Link to={ROUTES.REGISTER}>Create a student account</Link>
          </>
        ) : data.activeAttemptId ? (
          <Button
            size="lg"
            leadingIcon={<RotateCcw aria-hidden="true" />}
            onClick={() => {
              void navigate(practiceInstructionsPath(data.activeAttemptId ?? ''));
            }}
          >
            Resume practice test
          </Button>
        ) : (
          <Button
            size="lg"
            leadingIcon={<Play aria-hidden="true" />}
            loading={create.isPending}
            disabled={!data.canStart}
            onClick={start}
          >
            Start Practice Test
          </Button>
        )}
      </div>
      {isVisitor && blocked && <p className={styles.note}>{blocked}</p>}
      {/* Kept so a screen reader announces the state change after a refresh of the allowance. */}
      <p className={styles.note} role="status">
        {data.limitReached ? 'The daily practice limit has been reached.' : ''}
      </p>
    </div>
  );
}

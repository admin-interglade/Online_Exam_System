import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Play, RotateCcw } from 'lucide-react';

import { type LoginRedirectState, ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useCreatePracticeAttempt, usePracticeInfo } from '@/hooks/use-practice-test';
import { useExamCategories } from '@/hooks/use-public-site-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type PracticeInfo } from '@/types/practice-test';

import { FactList } from '../components/FactList';
import { PUBLIC_PRACTICE_PATH } from '../paths';
import {
  blockedMessage,
  type FailureText,
  formatDuration,
  formatResetTime,
  loadFailureText,
  startFailureText,
} from '../practice-model';
import { usePracticePaths } from '../use-practice-paths';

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
  const paths = usePracticePaths();
  // A visitor has no category of their own: they choose one. A student's is the session's.
  const [chosen, setChosen] = useState<string | null>(null);
  const info = usePracticeInfo(chosen);
  const categories = useExamCategories();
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
    create.mutate(isVisitor ? chosen : data.categoryId, {
      onSuccess: (attempt) => {
        void navigate(
          attempt.status === 'IN_PROGRESS'
            ? paths.run(attempt.attemptId)
            : paths.instructions(attempt.attemptId),
        );
      },
      onError: (error) => {
        setFailure(startFailureText(normalizeApiError(error), data.timeZone, isVisitor));
      },
    });
  };

  const categoryOptions = (categories.data ?? []).map((category) => ({
    value: category.id,
    label: category.appliesTo ? `${category.name} (${category.appliesTo})` : category.name,
  }));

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
      {isVisitor && data.startBlockedReason !== 'STUDENT_ACCOUNT_REQUIRED' && (
        <Card as="section" title="Choose your category">
          <div className={styles.stack}>
            <Select
              label="Exam category"
              required
              options={categoryOptions}
              value={chosen}
              placeholder={categories.isPending ? 'Loading categories…' : 'Select your category'}
              disabled={categories.isPending || categoryOptions.length === 0}
              helperText={
                categories.isError ||
                (categories.data !== undefined && categoryOptions.length === 0)
                  ? 'Categories are not available right now. Please try again later.'
                  : 'No account is needed to practise.'
              }
              onChange={(value) => {
                setFailure(null);
                setChosen(value);
              }}
            />
          </div>
        </Card>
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
        {isVisitor &&
        data.startBlockedReason === 'STUDENT_ACCOUNT_REQUIRED' ? null : data.activeAttemptId ? (
          <Button
            size="lg"
            leadingIcon={<RotateCcw aria-hidden="true" />}
            onClick={() => {
              void navigate(paths.instructions(data.activeAttemptId ?? ''));
            }}
          >
            Resume practice test
          </Button>
        ) : (
          <Button
            size="lg"
            leadingIcon={<Play aria-hidden="true" />}
            loading={create.isPending}
            disabled={!data.canStart || (isVisitor && chosen === null)}
            onClick={start}
          >
            Start Practice Test
          </Button>
        )}
        {isVisitor && data.startBlockedReason !== 'STUDENT_ACCOUNT_REQUIRED' && (
          <>
            <Link to={ROUTES.LOGIN} state={signInState}>
              Sign in
            </Link>
            <Link to={ROUTES.REGISTER}>Create a student account</Link>
          </>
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

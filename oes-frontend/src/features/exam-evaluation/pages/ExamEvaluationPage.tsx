import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, BarChart3, RefreshCw, RotateCcw, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';
import { useAccess } from '@/hooks/use-access';
import {
  evaluationInFlight,
  useEvaluationOverview,
  usePublishResults,
  useRetryFailedJobs,
  useRunRankings,
} from '@/hooks/use-exam-evaluation';
import { type EvaluationOverview, type ReEvaluationSummary } from '@/types/exam-evaluation';

import { EXAM_EVALUATION_MANAGE } from '../access';
import { ReEvaluateDialog } from '../components/ReEvaluateDialog';
import {
  canPublish,
  describeEvaluationFailure,
  type EvaluationAction,
  type EvaluationFailure,
  formatAge,
  formatDuration,
  jobsInFlight,
  queueHealth,
} from '../evaluation-model';

import styles from '../ExamEvaluation.module.css';

const RANKING_TEXT = {
  RUNNING: 'Running now',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
} as const;

const RE_EVALUATION_TONE = {
  QUEUED: 'info',
  PROCESSING: 'info',
  COMPLETED: 'success',
  FAILED: 'error',
} as const;

const dateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Not yet';

function Counters({ overview }: { overview: EvaluationOverview }) {
  const { evaluation } = overview;
  return (
    <div className={styles.counters} role="group" aria-label="Evaluation queue">
      <StatCard label="Submitted attempts" value={overview.submittedAttempts} />
      <StatCard label="Queued" value={evaluation.queued} />
      <StatCard label="Processing" value={evaluation.processing} />
      <StatCard label="Retrying" value={evaluation.retrying} tone="warning" />
      <StatCard
        label="Failed"
        value={evaluation.failed}
        tone={evaluation.failed > 0 ? 'error' : 'neutral'}
        highlighted={evaluation.failed > 0}
      />
      <StatCard label="Completed" value={evaluation.completed} tone="success" />
    </div>
  );
}

function QueueHealthCard({ overview }: { overview: EvaluationOverview }) {
  const health = queueHealth(overview);
  return (
    <Card as="section" aria-label="Queue health" title="Queue health">
      <div className={styles.column}>
        <span className={styles.badges}>
          {health === 'OK' && <Badge tone="success">Workers are keeping up</Badge>}
          {health === 'BEHIND' && <Badge tone="warning">Workers are behind</Badge>}
          {health === 'FAILED' && <Badge tone="error">Some evaluations failed</Badge>}
        </span>
        <dl className={styles.facts}>
          <dt>Oldest waiting job</dt>
          <dd>{formatAge(overview.queue.oldestQueuedAgeSeconds)}</dd>
          <dt>Average time per attempt</dt>
          <dd>{formatDuration(overview.queue.avgProcessingMs)}</dd>
          <dt>Answer key version</dt>
          <dd>{overview.answerKeyVersion}</dd>
        </dl>
      </div>
    </Card>
  );
}

function RankingCard({ overview }: { overview: EvaluationOverview }) {
  const { ranking } = overview;
  return (
    <Card as="section" aria-label="Ranking" title="Ranking">
      {ranking ? (
        <dl className={styles.facts}>
          <dt>Status</dt>
          <dd>{RANKING_TEXT[ranking.status]}</dd>
          <dt>Last calculated</dt>
          <dd>{dateTime(ranking.computedAt)}</dd>
          <dt>Students ranked</dt>
          <dd>{ranking.population ?? 'Not available'}</dd>
        </dl>
      ) : (
        <p className={styles.muted}>
          Rankings have not been calculated yet. They run by themselves once every attempt is
          evaluated.
        </p>
      )}
    </Card>
  );
}

function PublicationCard({ overview }: { overview: EvaluationOverview }) {
  const ready = canPublish(overview);
  return (
    <Card as="section" aria-label="Publication" title="Publication">
      <div className={styles.column}>
        {ready ? (
          <Alert status="success" title="Ready to publish">
            Every attempt is evaluated and the rankings are complete.
          </Alert>
        ) : (
          <Alert status="warning" title="Not ready to publish">
            {overview.blockers.length > 0
              ? 'These need to be finished first:'
              : 'The server has not marked the results as ready yet.'}
            {overview.blockers.length > 0 && (
              <ul className={styles.blockers}>
                {overview.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        <dl className={styles.facts}>
          <dt>Published results</dt>
          <dd>{overview.published.count}</dd>
          <dt>Last published</dt>
          <dd>{dateTime(overview.published.publishedAt)}</dd>
        </dl>
      </div>
    </Card>
  );
}

function FailedJobsCard({ overview }: { overview: EvaluationOverview }) {
  if (overview.failedJobs.length === 0) return null;
  return (
    <Card
      as="section"
      aria-label="Failed evaluations"
      title="Failed evaluations"
      description="These attempts could not be evaluated after repeated tries. No student is marked as failed because of this."
    >
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Attempt</th>
              <th scope="col">Error</th>
              <th scope="col">Tries</th>
              <th scope="col">Last try</th>
            </tr>
          </thead>
          <tbody>
            {overview.failedJobs.map((job) => (
              <tr key={job.jobId}>
                <td className={styles.mono}>{job.attemptId}</td>
                <td>
                  {job.errorCode ?? 'Unknown error'}
                  {job.errorMessage ? <div className={styles.muted}>{job.errorMessage}</div> : null}
                </td>
                <td>{job.attempts}</td>
                <td>{dateTime(job.lastAttemptAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ReEvaluationsCard({ items }: { items: readonly ReEvaluationSummary[] }) {
  return (
    <Card as="section" aria-label="Recent re-evaluations" title="Recent re-evaluations">
      {items.length === 0 ? (
        <p className={styles.muted}>This exam has not been re-evaluated.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Key version</th>
                <th scope="col">Status</th>
                <th scope="col">Reason</th>
                <th scope="col">Requested</th>
                <th scope="col">Attempts</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>{item.answerKeyVersion}</td>
                  <td>
                    <Badge tone={RE_EVALUATION_TONE[item.status]}>{item.status}</Badge>
                  </td>
                  <td>{item.reason ?? '—'}</td>
                  <td>{item.requestedAt ? dateTime(item.requestedAt) : '—'}</td>
                  <td>
                    {item.attemptsQueued === null
                      ? '—'
                      : `${String(item.completedCount ?? 0)} of ${String(item.attemptsQueued)}`}
                    {item.failedCount ? ` (${String(item.failedCount)} failed)` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type Dialog = 'publish' | 're-evaluate' | null;

/**
 * Evaluation of one exam for central admins: how far the workers are, the ranking, whether the
 * results can be published, failed jobs and re-evaluation. The page refreshes by itself while
 * work is unfinished. The buttons are a convenience: the server repeats every check.
 */
export function ExamEvaluationPage() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const manage = can(EXAM_EVALUATION_MANAGE);
  const query = useEvaluationOverview(examId);
  const retry = useRetryFailedJobs(examId);
  const rankings = useRunRankings(examId);
  const publish = usePublishResults(examId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [failure, setFailure] = useState<EvaluationFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const back = (
    <Link to={EXAM_SCHEDULING_PATHS.detail(examId)}>
      <ArrowLeft aria-hidden="true" /> Back to the exam event
    </Link>
  );

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading the evaluation" className={styles.page}>
        <PageHeader title="Exam evaluation" />
        <Skeleton variant="block" height="var(--space-24)" />
      </div>
    );
  }

  if (query.isError) {
    const described = describeEvaluationFailure(query.error, 'load');
    return (
      <div className={styles.page}>
        {back}
        <PageHeader title="Exam evaluation" />
        <ErrorState
          title={described.title}
          message={described.message}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  const overview = query.data;
  const busy = retry.isPending || rankings.isPending || publish.isPending;

  const run = (action: EvaluationAction, work: Promise<unknown>, done: string) => {
    setFailure(null);
    setNotice(null);
    return work.then(
      () => {
        setNotice(done);
      },
      (failed: unknown) => {
        setFailure(describeEvaluationFailure(failed, action));
      },
    );
  };

  const actions = manage ? (
    <div className={styles.actions}>
      <Button
        variant="secondary"
        leadingIcon={<BarChart3 aria-hidden="true" />}
        disabled={busy}
        loading={rankings.isPending}
        onClick={() =>
          void run('rankings', rankings.mutateAsync(undefined), 'A ranking run was queued.')
        }
      >
        Run ranking
      </Button>
      <Button
        variant="secondary"
        leadingIcon={<RotateCcw aria-hidden="true" />}
        disabled={busy || overview.evaluation.failed === 0}
        loading={retry.isPending}
        onClick={() =>
          void run(
            'retry',
            retry.mutateAsync(undefined),
            'The failed evaluations were queued again.',
          )
        }
      >
        Retry failed jobs
      </Button>
      <Button
        variant="secondary"
        leadingIcon={<RefreshCw aria-hidden="true" />}
        disabled={busy}
        onClick={() => {
          setFailure(null);
          setNotice(null);
          setDialog('re-evaluate');
        }}
      >
        Re-evaluate
      </Button>
      <Button
        leadingIcon={<Send aria-hidden="true" />}
        disabled={busy || !canPublish(overview)}
        onClick={() => {
          setFailure(null);
          setNotice(null);
          setDialog('publish');
        }}
      >
        Publish results
      </Button>
    </div>
  ) : undefined;

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title="Exam evaluation"
        description={
          evaluationInFlight(overview)
            ? `${String(jobsInFlight(overview))} attempts are still being evaluated. This page refreshes by itself.`
            : 'Scores, rankings and publication of this exam.'
        }
        actions={actions}
      />
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
          {failure.issues.length > 0 && (
            <ul className={styles.blockers}>
              {failure.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {notice && (
        <Alert status="success" title={notice}>
          The status below shows what the server now holds.
        </Alert>
      )}
      {!manage && (
        <Alert status="info" title="View only">
          You can see the evaluation, but publishing and re-evaluating need the permission to
          publish results.
        </Alert>
      )}
      <Counters overview={overview} />
      <div className={styles.twoColumns}>
        <QueueHealthCard overview={overview} />
        <RankingCard overview={overview} />
      </div>
      <PublicationCard overview={overview} />
      <FailedJobsCard overview={overview} />
      <ReEvaluationsCard items={overview.reEvaluations} />

      <ConfirmDialog
        open={dialog === 'publish'}
        title="Publish the results?"
        description="Students will see their score, result and rank straight away. Published results stay visible; a later re-evaluation updates the values and is audited."
        confirmLabel="Publish results"
        onCancel={() => {
          setDialog(null);
        }}
        onConfirm={async () => {
          await run('publish', publish.mutateAsync(undefined), 'The results were published.');
          setDialog(null);
        }}
      />
      {dialog === 're-evaluate' && (
        <ReEvaluateDialog
          examId={examId}
          currentVersion={overview.answerKeyVersion}
          onChanged={() => void query.refetch()}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

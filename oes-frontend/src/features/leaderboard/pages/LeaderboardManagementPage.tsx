import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Calculator, ListOrdered, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';
import { useAccess } from '@/hooks/use-access';
import {
  useCalculateRankings,
  useLeaderboardStatus,
  usePublishLeaderboard,
} from '@/hooks/use-leaderboard';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';

import { LEADERBOARD_ADMIN_MANAGE } from '../access';
import { SnapshotCard } from '../components/SnapshotCard';
import { formatCount } from '../leaderboard-model';
import { LEADERBOARD_PATHS } from '../paths';

import styles from '../Leaderboard.module.css';

/**
 * Admin → Exams → Leaderboard Management: calculate a ranking version, review its status and
 * publish it. Ranks are calculated by the server only; students see nothing until publication.
 */
export function LeaderboardManagementPage() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const manage = can(LEADERBOARD_ADMIN_MANAGE);
  const notify = useNotify();
  const status = useLeaderboardStatus(examId);
  const calculate = useCalculateRankings(examId);
  const publish = usePublishLeaderboard(examId);
  const [confirming, setConfirming] = useState(false);
  const failure = calculate.error ?? publish.error;

  const back = (
    <Link className={styles.back} to={EXAM_SCHEDULING_PATHS.detail(examId)}>
      <ArrowLeft aria-hidden="true" /> Exam
    </Link>
  );

  if (status.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {back}
        <Skeleton height="calc(var(--size-control-lg) * 6)" />
      </div>
    );
  }
  if (status.isError) {
    return (
      <div className={styles.page}>
        {back}
        <ErrorState
          title="Leaderboard status unavailable"
          message={normalizeApiError(status.error).userMessage}
          retrying={status.isFetching}
          onRetry={() => void status.refetch()}
        />
      </div>
    );
  }

  const data = status.data;
  const latest = data.latest;
  const runCalculation = async () => {
    calculate.reset();
    publish.reset();
    const result = await calculate.mutateAsync();
    notify.success(
      `Ranking version ${String(result.rankingVersion)} calculated for ${formatCount(result.processedStudents)} students. Review it, then publish.`,
    );
  };
  const runPublish = async () => {
    if (!latest) return;
    await publish.mutateAsync(latest.rankingVersion);
    setConfirming(false);
    notify.success(`Ranking version ${String(latest.rankingVersion)} is now visible to students.`);
  };

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title="Leaderboard management"
        description={`${data.levelName} · exam cycle ${data.examCycle ?? 'unknown'} · shared by ${String(data.exams.length)} exam${data.exams.length === 1 ? '' : 's'} of this level and cycle`}
        actions={
          <CtaLink
            to={LEADERBOARD_PATHS.rules(examId)}
            variant="secondary"
            size="md"
            leadingIcon={<ListOrdered aria-hidden="true" />}
          >
            Ranking rules
          </CtaLink>
        }
      />

      {failure && (
        <Alert
          status="error"
          title="That did not work"
          onDismiss={() => {
            calculate.reset();
            publish.reset();
          }}
        >
          {normalizeApiError(failure).userMessage}
        </Alert>
      )}
      {data.resultsChangedSinceCalculation && (
        <Alert status="warning" title="Results changed">
          Published results changed after the latest calculation. Recalculate before publishing.
        </Alert>
      )}

      <div className={styles.counters} role="group" aria-label="Leaderboard summary">
        <StatCard label="Eligible published results" value={formatCount(data.eligibleResults)} />
        <StatCard label="Latest version" value={latest ? latest.rankingVersion : '—'} />
        <StatCard label="Published version" value={data.published?.rankingVersion ?? '—'} />
      </div>

      <div className={styles.cards}>
        <SnapshotCard
          title="Latest calculation"
          snapshot={latest}
          emptyText="Rankings have not been calculated yet."
        />
        <SnapshotCard
          title="Visible to students"
          snapshot={data.published}
          emptyText="Nothing is published yet: students see “Leaderboard is not available yet.”"
        />
      </div>

      <Card as="section" title="Actions" aria-label="Actions">
        <div className={styles.column}>
          {data.blockers.length > 0 && (
            <ul className={styles.blockers}>
              {data.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          )}
          {manage ? (
            <div className={styles.actions}>
              <Button
                leadingIcon={<Calculator aria-hidden="true" />}
                loading={calculate.isPending || latest?.status === 'CALCULATING'}
                disabled={!data.canCalculate || publish.isPending}
                onClick={() => void runCalculation().catch(() => undefined)}
              >
                {calculate.isPending ? 'Calculating rankings…' : 'Calculate rankings'}
              </Button>
              <Button
                variant="secondary"
                leadingIcon={<Send aria-hidden="true" />}
                disabled={!data.canPublish || calculate.isPending}
                onClick={() => setConfirming(true)}
              >
                Publish leaderboard
              </Button>
            </div>
          ) : (
            <p className={styles.muted}>
              You can view the status. Calculating and publishing need the results publishing
              permission.
            </p>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={confirming}
        title={`Publish ranking version ${String(latest?.rankingVersion ?? '')}?`}
        description={`${formatCount(latest?.processedStudents ?? 0)} students become visible on the ${data.levelName} leaderboard for ${data.examCycle ?? ''}.${data.published ? ` It replaces version ${String(data.published.rankingVersion)}.` : ''}`}
        confirmLabel="Publish leaderboard"
        onConfirm={runPublish}
        onError={() => setConfirming(false)}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}

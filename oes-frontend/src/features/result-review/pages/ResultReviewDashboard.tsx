import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, RefreshCw, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';
import { useAccess } from '@/hooks/use-access';
import { useReviewList, useReviewOptions, useReviewSummary } from '@/hooks/use-result-review';
import { normalizeApiError } from '@/services/api/api-error';
import { type ReviewListQuery } from '@/types/result-review';

import { RESULT_REVIEW_MANAGE } from '../access';
import { ResultReviewFilters } from '../components/ResultReviewFilters';
import { ResultReviewTable } from '../components/ResultReviewTable';
import { ResultStatisticsCards } from '../components/ResultStatisticsCards';
import { ScoreDistributionChart } from '../components/ScoreDistributionChart';
import { RESULT_REVIEW_PATHS } from '../paths';
import {
  activeFilterCount,
  DEFAULT_QUERY,
  describeFailure,
  plural,
  queryFromSearch,
  searchFromQuery,
  STAGE_LABELS,
  STAGE_TONES,
} from '../review-model';

import styles from '../ResultReview.module.css';

/**
 * Admin → Exams → Results → Review (screens A and B): where the exam stands, its statistics and
 * score distribution, and every attempt with its review status. All of it is the server's.
 */
export function ResultReviewDashboard() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const manage = can(RESULT_REVIEW_MANAGE);
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => queryFromSearch(searchParams), [searchParams]);
  const summary = useReviewSummary(examId);
  const list = useReviewList(examId, query);
  const options = useReviewOptions(examId);

  const update = (patch: Partial<ReviewListQuery>, resetPage = true) => {
    const next = { ...query, ...patch, ...(resetPage && !('page' in patch) ? { page: 1 } : {}) };
    setSearchParams(searchFromQuery(next), { replace: true });
  };

  const back = (
    <Link className={styles.back} to={EXAM_SCHEDULING_PATHS.detail(examId)}>
      <ArrowLeft aria-hidden="true" /> Exam
    </Link>
  );

  if (summary.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {back}
        <Skeleton height="calc(var(--size-control-lg) * 2)" />
        <Skeleton height="calc(var(--size-control-lg) * 6)" />
      </div>
    );
  }
  if (summary.isError) {
    const failure = describeFailure(summary.error, 'load');
    return (
      <div className={styles.page}>
        {back}
        <ErrorState
          title={failure.title}
          message={failure.message}
          retrying={summary.isFetching}
          onRetry={
            normalizeApiError(summary.error).kind === 'forbidden'
              ? undefined
              : () => void summary.refetch()
          }
        />
      </div>
    );
  }

  const data = summary.data;
  const listError = list.isError ? describeFailure(list.error, 'load').message : false;
  const refreshing = summary.isFetching || list.isFetching;

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title="Result review"
        description={`${data.examTitle} · ${data.levelName}${data.examCycle ? ` · exam cycle ${data.examCycle}` : ''}`}
        actions={
          <div className={styles.actions}>
            <Button
              variant="secondary"
              leadingIcon={<RefreshCw aria-hidden="true" />}
              loading={refreshing}
              onClick={() => {
                void summary.refetch();
                void list.refetch();
              }}
            >
              Refresh
            </Button>
            <CtaLink
              to={RESULT_REVIEW_PATHS.publish(examId)}
              variant={manage ? 'primary' : 'secondary'}
              size="md"
              leadingIcon={<Send aria-hidden="true" />}
            >
              {manage ? 'Publish results' : 'Publication status'}
            </CtaLink>
          </div>
        }
      />

      <div className={styles.row}>
        <span className={styles.muted}>Stage:</span>
        <Badge tone={STAGE_TONES[data.stage]}>{STAGE_LABELS[data.stage]}</Badge>
      </div>

      {data.pendingReview > 0 && (
        <Alert status="warning" title="Review needed before publication">
          {plural(data.pendingReview, 'attempt')} {data.pendingReview === 1 ? 'is' : 'are'} still
          pending review. Results cannot be published until each one is approved, withheld or
          disqualified.
        </Alert>
      )}
      {data.pendingEvaluation > 0 && (
        <Alert status="info" title="Evaluation still running">
          {plural(data.pendingEvaluation, 'attempt')}{' '}
          {data.pendingEvaluation === 1 ? 'has' : 'have'} not finished evaluation.
        </Alert>
      )}

      <ResultStatisticsCards summary={data} />
      <ScoreDistributionChart
        distribution={data.scoreDistribution}
        empty={data.eligibleResults === 0}
      />

      <Card as="section" title="Attempts" aria-label="Attempts">
        <div className={styles.column}>
          <ResultReviewFilters
            query={query}
            options={options.data ?? null}
            totalItems={list.data?.pagination.totalItems ?? null}
            onChange={(patch) => update(patch)}
            onReset={() => update(DEFAULT_QUERY)}
          />
          <ResultReviewTable
            query={query}
            list={list.data}
            loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
            error={listError}
            filtered={activeFilterCount(query) > 0}
            onRetry={() => void list.refetch()}
            onPageChange={(page) => update({ page }, false)}
            onPageSizeChange={(pageSize) => update({ pageSize })}
            onClearFilters={() => update(DEFAULT_QUERY)}
          />
        </div>
      </Card>
    </div>
  );
}

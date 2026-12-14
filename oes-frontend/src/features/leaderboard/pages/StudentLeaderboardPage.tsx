import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Crosshair, SearchX, Trophy } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useLeaderboard, useLeaderboardOptions } from '@/hooks/use-leaderboard';
import { type LeaderboardQuery } from '@/types/leaderboard';

import { LeaderboardFilters } from '../components/LeaderboardFilters';
import { MY_RANK_ID, MyRankCard } from '../components/MyRankCard';
import { MY_ROW_ID, RankingTable } from '../components/RankingTable';
import {
  DEFAULT_QUERY,
  formatDateTime,
  PAGE_SIZE_OPTIONS,
  problemOf,
  queryFromSearch,
  SCOPE_LABELS,
  searchFromQuery,
  withFilters,
} from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

const FLASH_MS = 2_000;

/**
 * Student Dashboard → Leaderboard. Shows only what the server returns for a published
 * leaderboard: one page of ranks, names as served (masked when the organization says so) and the
 * student's own position. Filters and the page live in the URL, so back/forward and a reload
 * keep them.
 */
export function StudentLeaderboardPage() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryFromSearch(params), [params]);
  const board = useLeaderboard(query);
  const options = useLeaderboardOptions(query.examCycleId, query.level);
  const myRankRef = useRef<HTMLElement>(null);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => setFlash(false), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const setQuery = (next: LeaderboardQuery) => setParams(searchFromQuery(next));
  const data = board.data;
  const problem = board.isError ? problemOf(board.error) : null;
  const busy = board.isPlaceholderData && board.isFetching;
  const position = data?.studentPosition ?? null;
  const scopeLabel = `${SCOPE_LABELS[query.scope]} ranking`;

  const showMyRank = () => {
    if (!position) return;
    const target = position.isInsideCurrentPage
      ? document.getElementById(MY_ROW_ID)
      : myRankRef.current;
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
    setFlash(true);
  };

  if (board.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <PageHeader title="Leaderboard" description="Loading leaderboard…" />
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="calc(var(--size-control-lg) * 6)" />
      </div>
    );
  }

  if (problem?.kind === 'unpublished') {
    return (
      <div className={styles.page}>
        <PageHeader title="Leaderboard" />
        <EmptyState
          icon={Trophy}
          title="Leaderboard is not available yet."
          description="Rankings appear here once results are officially published."
        />
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Leaderboard"
        description={
          data
            ? `Exam cycle ${data.filters.examCycleId} · ${data.filters.levelName} · published ${formatDateTime(data.publishedAt)}`
            : 'Published rankings'
        }
        actions={
          position && (
            <Button
              variant="secondary"
              leadingIcon={<Crosshair aria-hidden="true" />}
              aria-controls={position.isInsideCurrentPage ? MY_ROW_ID : MY_RANK_ID}
              onClick={showMyRank}
            >
              My rank
            </Button>
          )
        }
      />

      <LeaderboardFilters
        query={query}
        applied={data?.filters}
        options={options.data}
        disabled={busy}
        onChange={(patch) => setQuery(withFilters(query, patch))}
        onReset={() => setQuery(DEFAULT_QUERY)}
      />

      {problem?.kind === 'invalid-filter' && (
        <Alert
          status="error"
          title="These filters can't be combined"
          action={
            <Button size="sm" variant="secondary" onClick={() => setQuery(DEFAULT_QUERY)}>
              Reset filters
            </Button>
          }
        >
          {problem.message}
        </Alert>
      )}
      {problem && problem.kind !== 'invalid-filter' && (
        <ErrorState
          title={
            problem.kind === 'network' ? 'You appear to be offline' : 'Leaderboard unavailable'
          }
          message={problem.message}
          retrying={board.isFetching}
          onRetry={() => void board.refetch()}
        />
      )}

      {data && !problem && (
        <>
          {data.ranking.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={
                data.pagination.totalItems === 0
                  ? 'No ranking records available'
                  : 'No more students on this page'
              }
              description="Try a different scope or clear some filters."
            />
          ) : (
            <RankingTable
              caption={`${scopeLabel}, page ${String(data.pagination.page)} of ${String(Math.max(1, data.pagination.totalPages))}`}
              rows={data.ranking}
              showSchool={data.privacy.showSchool}
              busy={busy}
            />
          )}
          {data.pagination.totalItems > 0 && (
            <Pagination
              page={query.page}
              pageSize={query.pageSize}
              totalItems={data.pagination.totalItems}
              pageSizeOptions={PAGE_SIZE_OPTIONS}
              disabled={busy}
              onPageChange={(page) => setQuery({ ...query, page })}
              onPageSizeChange={(pageSize) => setQuery(withFilters(query, { pageSize }))}
            />
          )}
          {position && !position.isInsideCurrentPage && (
            <MyRankCard
              ref={myRankRef}
              position={position}
              scopeLabel={scopeLabel}
              highlighted={flash}
            />
          )}
          {!position && <p className={styles.muted}>You are not part of this ranking.</p>}
        </>
      )}
    </div>
  );
}

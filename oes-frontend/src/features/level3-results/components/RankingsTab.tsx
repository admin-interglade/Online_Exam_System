import { useMemo, useState } from 'react';
import { Calculator, Megaphone, Search, Trophy } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCalculateRankings, usePublishResults, useRankings } from '@/hooks/use-level3-results';
import { type RankingQuery, type RankingRow } from '@/types/level3-results';

import { LEVEL_3_RESULTS_MANAGE } from '../access';
import {
  describeResultsFailure,
  FINAL_RESULT_TEXT,
  formatDay,
  formatInstant,
  formatPercent,
  formatScore,
  PAGE_SIZE_OPTIONS,
  RANKING_STATUS_TEXT,
  type ResultsFailure,
  WINNER_TEXT,
} from '../level3-results-model';
import { ConfirmDialog } from './ConfirmDialog';
import { Feedback } from './Feedback';

import styles from '../Level3Results.module.css';

/**
 * Rankings: calculate from the finalized results, review, then publish to students, the
 * leaderboard and certificates. Publishing needs a current (not out-of-date) ranking.
 */
export function RankingsTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_RESULTS_MANAGE);
  const calculate = useCalculateRankings(examId);
  const publish = usePublishResults(examId);
  const [paging, setPaging] = useState<{ page: number; pageSize: number }>({
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const query = useMemo<RankingQuery>(
    () => ({ examId, search, ...paging }),
    [examId, search, paging],
  );
  const list = useRankings(query);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);

  const summary = list.data?.summary;
  const status = summary?.status ?? 'NOT_CALCULATED';

  const runCalculate = () => {
    setFailure(null);
    setNotice(null);
    calculate.mutate(undefined, {
      onSuccess: () => {
        setNotice('Rankings calculated. Review them, then publish the results.');
      },
      onError: (error) => {
        setFailure(describeResultsFailure(error, 'ranking'));
      },
    });
  };

  const columns: DataTableColumn<RankingRow>[] = [
    { id: 'rank', header: 'Rank', hideable: false, cell: (row) => row.rank ?? '—' },
    {
      id: 'student',
      header: 'Student',
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.name}>{row.studentName}</span>
          <span className={styles.muted}>
            {row.rollNumber}
            {row.schoolName ? ` · ${row.schoolName}` : ''}
          </span>
        </span>
      ),
    },
    { id: 'category', header: 'Category', cell: (row) => row.category ?? '—' },
    { id: 'categoryRank', header: 'Category rank', cell: (row) => row.categoryRank ?? '—' },
    { id: 'schoolRank', header: 'School rank', cell: (row) => row.schoolRank ?? '—' },
    {
      id: 'score',
      header: 'Score',
      cell: (row) => `${formatScore(row.score)} / ${formatScore(row.maximumMarks)}`,
    },
    { id: 'percentage', header: 'Percentage', cell: (row) => formatPercent(row.percentage) },
    {
      id: 'result',
      header: 'Result',
      cell: (row) => (
        <Badge tone={FINAL_RESULT_TEXT[row.result].tone} dot>
          {FINAL_RESULT_TEXT[row.result].label}
        </Badge>
      ),
    },
    {
      id: 'winner',
      header: 'Position',
      cell: (row) => (row.winnerType ? WINNER_TEXT[row.winnerType] : '—'),
    },
  ];

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      <div className={styles.grid}>
        <StatCard label="Ranked" value={summary?.ranked ?? '—'} />
        <StatCard label="Qualified" value={summary?.qualified ?? '—'} tone="success" />
        <StatCard
          label="Ranking status"
          value={RANKING_STATUS_TEXT[status].label}
          hint={
            summary?.calculatedAt
              ? `Calculated ${formatInstant(summary.calculatedAt)}${summary.rankingVersion ? `, version ${String(summary.rankingVersion)}` : ''}`
              : undefined
          }
        />
      </div>
      {manage && (
        <div className={styles.actions}>
          <Button
            variant="secondary"
            leadingIcon={<Calculator aria-hidden="true" />}
            loading={calculate.isPending}
            onClick={runCalculate}
          >
            {status === 'NOT_CALCULATED' ? 'Calculate rankings' : 'Recalculate rankings'}
          </Button>
          <Button
            leadingIcon={<Megaphone aria-hidden="true" />}
            disabled={status !== 'CALCULATED'}
            onClick={() => {
              setConfirmPublish(true);
            }}
          >
            Publish results
          </Button>
          {status === 'STALE' && (
            <span className={styles.muted}>
              A result changed after the last calculation. Recalculate before publishing.
            </span>
          )}
        </div>
      )}
      <DataTable
        caption="Level 3 rankings"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(row) => row.studentId}
        getRowLabel={(row) => row.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeResultsFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Roll number or name"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setPaging((current) => ({ ...current, page: 1 }));
              }}
            />
          </div>
        }
        pagination={
          list.data
            ? {
                page: paging.page,
                pageSize: paging.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setPaging((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  setPaging({ page: 1, pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Trophy}
            title="No rankings yet"
            description="Finalize the results, then calculate the rankings."
          />
        }
      />
      {confirmPublish && (
        <ConfirmDialog
          title="Publish results"
          description={`Students will see their results, the leaderboard opens and certificates are issued${summary?.calculatedAt ? ` (rankings of ${formatDay(summary.calculatedAt)})` : ''}. Students and schools are notified.`}
          confirmLabel="Publish results"
          action="publish"
          run={() =>
            publish.mutateAsync(undefined).then((result) => {
              setFailure(null);
              setNotice(
                result.unchanged
                  ? 'The results were already published.'
                  : `Results published. ${String(result.certificates)} certificates were issued.`,
              );
            })
          }
          onDone={() => undefined}
          onClose={() => {
            setConfirmPublish(false);
          }}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Trophy } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useStudentLeaderboard } from '@/hooks/use-level3-results';
import { type LeaderboardEntry } from '@/types/level3-results';

import {
  describeResultsFailure,
  formatScore,
  PAGE_SIZE_OPTIONS,
  WINNER_TEXT,
} from '../level3-results-model';

import styles from '../Level3Results.module.css';

/** The Level 3 leaderboard, from published results only. The server decides who may see it. */
export function LeaderboardPage() {
  const [params] = useSearchParams();
  const examId = params.get('examId') ?? '';
  const [paging, setPaging] = useState<{ page: number; pageSize: number }>({
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[1],
  });
  const board = useStudentLeaderboard(examId, paging.page, paging.pageSize);

  const columns: DataTableColumn<LeaderboardEntry>[] = [
    { id: 'rank', header: 'Rank', hideable: false, cell: (row) => row.rank },
    { id: 'name', header: 'Student', cell: (row) => row.studentName },
    { id: 'school', header: 'School', cell: (row) => row.schoolName ?? '—' },
    { id: 'category', header: 'Category', cell: (row) => row.category ?? '—' },
    { id: 'score', header: 'Score', cell: (row) => formatScore(row.score) },
    {
      id: 'winner',
      header: 'Position',
      cell: (row) =>
        row.winnerType ? <Badge tone="success">{WINNER_TEXT[row.winnerType]}</Badge> : '—',
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader title="Level 3 leaderboard" description="Top performers of the Level 3 exam." />
      {examId === '' ? (
        <EmptyState
          icon={Trophy}
          title="No exam selected"
          description="Open the leaderboard from your Level 3 result."
        />
      ) : (
        <DataTable
          caption="Level 3 leaderboard"
          hideCaption
          columns={columns}
          rows={[...(board.data?.items ?? [])]}
          getRowId={(row) => `${String(row.rank)}-${row.studentName}`}
          getRowLabel={(row) => row.studentName}
          loading={board.isPending || (board.isPlaceholderData && board.isFetching)}
          error={board.isError ? describeResultsFailure(board.error, 'load').message : false}
          onRetry={() => void board.refetch()}
          showColumnToggle={false}
          pagination={
            board.data
              ? {
                  page: paging.page,
                  pageSize: paging.pageSize,
                  totalItems: board.data.page.totalItems,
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
              title="The leaderboard is empty"
              description="It appears once the results are published."
            />
          }
        />
      )}
    </div>
  );
}

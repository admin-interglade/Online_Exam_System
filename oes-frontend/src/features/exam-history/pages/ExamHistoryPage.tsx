import { Link } from 'react-router';
import { History } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { DataTable } from '@/components/tables/DataTable';
import { type DataTableColumn } from '@/components/tables/types';
import { useAttemptHistory } from '@/hooks/use-reattempt';
import { type AttemptHistoryItem } from '@/types/reattempt';
import { formatDisplayDay } from '@/utils/display-day';

import { EXAM_HISTORY_CONTENT as COPY } from '../content/exam-history-content';
import { resultView, scoreText } from '../history-model';

import styles from '../ExamHistory.module.css';

const COLUMNS: DataTableColumn<AttemptHistoryItem>[] = [
  {
    id: 'attempt',
    header: COPY.columns.attempt,
    hideable: false,
    cell: (row) => COPY.attemptLabel(row.attemptNumber),
  },
  { id: 'exam', header: COPY.columns.exam, hideable: false, cell: (row) => row.examName },
  {
    id: 'date',
    header: COPY.columns.date,
    cell: (row) => formatDisplayDay(row.attemptDate) || COPY.notAvailable,
  },
  {
    id: 'score',
    header: COPY.columns.score,
    align: 'end',
    cell: (row) => scoreText(row) ?? COPY.notAvailable,
  },
  {
    id: 'result',
    header: COPY.columns.result,
    cell: (row) => {
      const view = resultView(row);
      return <Badge tone={view.tone}>{view.label}</Badge>;
    },
  },
  {
    id: 'rank',
    header: COPY.columns.rank,
    align: 'end',
    cell: (row) => (row.rank === null ? COPY.notAvailable : String(row.rank)),
  },
  { id: 'status', header: COPY.columns.status, cell: (row) => COPY.statuses[row.status] },
];

/** The student's Level 1 attempts, read-only. Pending results say "Result pending". */
export function ExamHistoryPage() {
  const history = useAttemptHistory();
  const rows = history.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader title={COPY.pageTitle} description={COPY.intro} />
      <DataTable
        caption={COPY.caption}
        hideCaption
        columns={COLUMNS}
        rows={rows}
        getRowId={(row) => `${String(row.attemptNumber)}-${row.examId}`}
        getRowLabel={(row) => COPY.attemptLabel(row.attemptNumber)}
        showColumnToggle={false}
        loading={history.isPending}
        error={history.isError ? COPY.loadError.message : false}
        onRetry={() => void history.refetch()}
        emptyState={
          <div className={styles.empty}>
            <History aria-hidden="true" />
            <p className={styles.strong}>{COPY.empty.title}</p>
            <p className={styles.muted}>{COPY.empty.message}</p>
          </div>
        }
      />
      <p>
        <Link to={ROUTES.STUDENT_REATTEMPT}>{COPY.nextAttempt}</Link>
      </p>
    </div>
  );
}

import { Link } from 'react-router';
import { ClipboardList } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { type StudentAttempts, type SupportAttempt } from '@/types/admin-support';

import { SUPPORT_PATHS } from '../access';
import { formatInstant, humanize, levelLabel } from '../support-model';

import styles from '../AdminSupport.module.css';

/** The attempts of the student that was searched, with a link to each timeline. */
export function AttemptList({ data }: { data: StudentAttempts }) {
  const columns: DataTableColumn<SupportAttempt>[] = [
    {
      id: 'attempt',
      header: 'Attempt ID',
      hideable: false,
      cell: (row) => <span className={styles.mono}>{row.attemptId}</span>,
    },
    {
      id: 'exam',
      header: 'Exam',
      cell: (row) => (
        <span>
          {row.examName ?? '—'}
          <br />
          <span className={`${styles.muted} ${styles.mono}`}>{row.examId}</span>
        </span>
      ),
    },
    { id: 'level', header: 'Level', cell: (row) => levelLabel(row.examLevel) },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => <Badge>{humanize(row.status)}</Badge>,
    },
    { id: 'started', header: 'Started at', cell: (row) => formatInstant(row.startedAt) },
    { id: 'submitted', header: 'Submitted at', cell: (row) => formatInstant(row.submittedAt) },
    {
      id: 'action',
      header: 'Action',
      hideable: false,
      cell: (row) => (
        <Link
          to={SUPPORT_PATHS.timeline(row.attemptId)}
          aria-label={`View timeline of ${row.attemptId}`}
        >
          View timeline
        </Link>
      ),
    },
  ];

  return (
    <section className={styles.panel} aria-label="Student attempts">
      <h2>{data.student.displayName}</h2>
      <p className={styles.muted}>
        {[data.student.schoolName, data.student.categoryName].filter(Boolean).join(' · ') ||
          'No school or category on record.'}
      </p>
      <DataTable
        caption="Attempts"
        hideCaption
        columns={columns}
        rows={data.attempts}
        getRowId={(row) => row.attemptId}
        getRowLabel={(row) => row.attemptId}
        showColumnToggle={false}
        emptyState={
          <EmptyState
            icon={ClipboardList}
            title="No attempts found"
            description="This student has not started any exam attempt."
          />
        }
      />
      {data.truncated && <p className={styles.muted}>Only the most recent attempts are listed.</p>}
    </section>
  );
}

import { useState } from 'react';
import { Link } from 'react-router';
import { Inbox } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useSharedReports } from '@/hooks/use-school-performance-queries';
import { type SharedReportSummary } from '@/types/school-performance';

import { sharedReportPath } from './paths';
import { formatInstant } from './performance-model';

import styles from './SchoolPerformance.module.css';

const PAGE_SIZE = 20;

/**
 * Performance reports the organization shared with the signed-in School Admin's school (decided
 * by the backend from the session), newest first.
 */
export function SharedReportsPage() {
  const [page, setPage] = useState(1);
  const reports = useSharedReports({ page, pageSize: PAGE_SIZE });

  const columns: DataTableColumn<SharedReportSummary>[] = [
    {
      id: 'sharedAt',
      header: 'Shared',
      hideable: false,
      cell: (item) => (
        <Link className={styles.name} to={sharedReportPath(item.id)}>
          {formatInstant(item.sharedAt)}
        </Link>
      ),
    },
    { id: 'sharedBy', header: 'Shared by', cell: (item) => item.sharedBy ?? 'Your organization' },
    { id: 'message', header: 'Message', cell: (item) => item.message ?? '—' },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Shared reports"
        description="Performance reports of your school shared by your organization."
      />
      <DataTable
        caption="Shared performance reports"
        columns={columns}
        rows={reports.data?.items ?? []}
        getRowId={(item) => item.id}
        getRowLabel={(item) => `Report shared ${formatInstant(item.sharedAt)}`}
        loading={reports.isPending}
        error={reports.isError ? 'The shared reports could not be loaded.' : false}
        onRetry={() => void reports.refetch()}
        pagination={
          reports.data
            ? {
                page: reports.data.page.page,
                pageSize: reports.data.page.pageSize,
                totalItems: reports.data.page.totalItems,
                onPageChange: setPage,
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Inbox}
            title="No shared reports yet"
            description="When your organization shares a performance report with your school, it appears here."
          />
        }
      />
    </div>
  );
}

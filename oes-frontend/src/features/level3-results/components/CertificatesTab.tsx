import { useState } from 'react';
import { Award } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAdminCertificates } from '@/hooks/use-level3-results';
import { type AdminCertificate } from '@/types/level3-results';

import { describeResultsFailure, formatDay, PAGE_SIZE_OPTIONS } from '../level3-results-model';

const TYPE_TEXT = {
  WINNER: 'Winner',
  QUALIFIED: 'Qualified',
  PARTICIPATION: 'Participation',
} as const;

/** Certificate records issued when the results were published. */
export function CertificatesTab({ examId }: { examId: string }) {
  const [paging, setPaging] = useState<{ page: number; pageSize: number }>({
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const list = useAdminCertificates(examId, paging.page, paging.pageSize);

  const columns: DataTableColumn<AdminCertificate>[] = [
    { id: 'number', header: 'Certificate', hideable: false, cell: (row) => row.certificateNumber },
    {
      id: 'student',
      header: 'Student',
      cell: (row) => `${row.studentName}${row.rollNumber ? ` (${row.rollNumber})` : ''}`,
    },
    { id: 'type', header: 'Type', cell: (row) => TYPE_TEXT[row.type] },
    { id: 'rank', header: 'Rank', cell: (row) => row.rank ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => (
        <Badge tone={row.status === 'ISSUED' ? 'success' : 'danger'} dot>
          {row.status === 'ISSUED' ? 'Issued' : 'Revoked'}
        </Badge>
      ),
    },
    { id: 'issued', header: 'Issued', cell: (row) => formatDay(row.issueDate) },
  ];

  return (
    <DataTable
      caption="Level 3 certificates"
      hideCaption
      columns={columns}
      rows={[...(list.data?.items ?? [])]}
      getRowId={(row) => row.id}
      getRowLabel={(row) => row.certificateNumber}
      loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
      error={list.isError ? describeResultsFailure(list.error, 'load').message : false}
      onRetry={() => void list.refetch()}
      showColumnToggle={false}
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
          icon={Award}
          title="No certificates yet"
          description="Certificates are issued when the results are published."
        />
      }
    />
  );
}

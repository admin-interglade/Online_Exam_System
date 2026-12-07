import { useSearchParams } from 'react-router';
import { Mail } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useStudentEmailHistory } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentEmail } from '@/types/email';

import { DeliveryStatusBadge } from '../components/DeliveryStatusBadge';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, pageSizeFrom, positiveInt } from '../list-model';
import { formatDateTime } from '../notification-labels';

import styles from '../EmailNotifications.module.css';

const COLUMNS: DataTableColumn<StudentEmail>[] = [
  { id: 'eventType', header: 'Email', hideable: false, cell: (email) => email.eventLabel },
  { id: 'subject', header: 'Subject', cell: (email) => email.subject },
  { id: 'sentAt', header: 'Sent', cell: (email) => formatDateTime(email.sentAt) },
  {
    id: 'status',
    header: 'Delivery status',
    cell: (email) => <DeliveryStatusBadge status={email.status} />,
  },
];

/** The signed-in student's own emails, as the backend returns them: nothing internal. */
export function StudentEmailHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = positiveInt(searchParams.get('page'), 1);
  const pageSize = pageSizeFrom(searchParams.get('pageSize'));
  const emails = useStudentEmailHistory(page, pageSize);
  const loadError = emails.isError ? normalizeApiError(emails.error) : null;

  const go = (nextPage: number, nextPageSize: number) => {
    const params = new URLSearchParams();
    if (nextPageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(nextPageSize));
    if (nextPage !== 1) params.set('page', String(nextPage));
    setSearchParams(params, { replace: true });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="My emails"
        description="Emails the portal sent to you, newest first. Check your spam folder if one is marked as sent but has not arrived."
      />
      <DataTable
        caption="My emails"
        hideCaption
        columns={COLUMNS}
        rows={emails.data?.items ?? []}
        getRowId={(email) => email.id}
        getRowLabel={(email) => email.subject}
        showColumnToggle={false}
        loading={emails.isPending || (emails.isPlaceholderData && emails.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view this email history.'
              : 'Your emails could not be loaded.'
            : false
        }
        onRetry={() => void emails.refetch()}
        pagination={
          emails.data
            ? {
                page,
                pageSize,
                totalItems: emails.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  go(next, pageSize);
                },
                onPageSizeChange: (next) => {
                  go(1, next);
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Mail}
            title="No emails yet"
            description="Emails about your registration, payments, exams and results will be listed here."
          />
        }
      />
    </div>
  );
}

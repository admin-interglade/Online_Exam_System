import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSharedReport } from '@/hooks/use-school-performance-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { SchoolReportView } from './components/SchoolReportView';
import { SHARED_REPORTS_PATH } from './paths';
import { formatInstant } from './performance-model';

import styles from './SchoolPerformance.module.css';

/** One performance report shared with the School Admin's school (a frozen snapshot). */
export function SharedReportDetailPage() {
  const { shareId = '' } = useParams();
  const report = useSharedReport(shareId);
  const error = report.isError ? normalizeApiError(report.error) : null;

  return (
    <div className={styles.page}>
      <Link to={SHARED_REPORTS_PATH} className={styles.inline}>
        <ArrowLeft aria-hidden="true" size={16} /> Back to shared reports
      </Link>
      <PageHeader
        title={report.data ? report.data.report.school.name : 'Shared report'}
        description={
          report.data
            ? `Shared ${formatInstant(report.data.sharedAt)}${
                report.data.sharedBy ? ` by ${report.data.sharedBy}` : ''
              }. The figures are as they were when shared.`
            : undefined
        }
      />
      {report.isPending && <Skeleton height="var(--space-24)" />}
      {error && (
        <ErrorState
          title={error.kind === 'notFound' ? 'Report not found' : 'The report could not be loaded'}
          message={
            error.kind === 'notFound'
              ? 'This report was not shared with your school.'
              : 'Try again in a moment.'
          }
          onRetry={error.kind === 'notFound' ? undefined : () => void report.refetch()}
          retrying={report.isFetching}
        />
      )}
      {report.data && (
        <>
          {report.data.message && (
            <Card title="Message">
              <p>{report.data.message}</p>
            </Card>
          )}
          <SchoolReportView report={report.data.report} />
        </>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { ArrowLeft, Share2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSchoolPerformance, useSchoolShares } from '@/hooks/use-school-performance-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { filterParams } from '@/services/school-performance/school-performance-service';

import { SchoolReportView } from './components/SchoolReportView';
import { ShareDialog } from './components/ShareDialog';
import { SCHOOL_PERFORMANCE_PATH } from './paths';
import { formatInstant, readFilters } from './performance-model';

import styles from './SchoolPerformance.module.css';

function RecentShares({ schoolId }: { schoolId: string }) {
  const shares = useSchoolShares(schoolId);
  const items = shares.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section className={styles.stack}>
      <h2 className={styles.sectionTitle}>Shared with the school</h2>
      <ul className={styles.reportList}>
        {items.map((item) => {
          const viewed = item.recipients.filter((r) => r.viewedAt !== null).length;
          const failed = item.recipients.filter((r) => r.deliveryStatus === 'FAILED').length;
          return (
            <li key={item.id} className={styles.inline}>
              <span>{formatInstant(item.sharedAt)}</span>
              <span className={styles.muted}>
                {item.sharedBy.name ?? 'An administrator'} · {item.recipients.length} recipients ·{' '}
                {viewed} viewed
              </span>
              {failed > 0 && (
                <Badge tone="error" size="sm">
                  {failed} email{failed === 1 ? '' : 's'} not delivered
                </Badge>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * One school's performance (Organization Admin). The filters come from the URL, the same ones the
 * comparison page used, and the back link returns to it with the filters (and view) kept.
 */
export function SchoolPerformanceDetailPage() {
  const { schoolId = '' } = useParams();
  const location = useLocation();
  const filters = useMemo(
    () => readFilters(new URLSearchParams(location.search)),
    [location.search],
  );
  const report = useSchoolPerformance(schoolId, filterParams(filters));
  const [sharing, setSharing] = useState(false);
  const error = report.isError ? normalizeApiError(report.error) : null;
  const back = (
    <Link to={`${SCHOOL_PERFORMANCE_PATH}${location.search}`} className={styles.inline}>
      <ArrowLeft aria-hidden="true" size={16} /> Back to school performance
    </Link>
  );

  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title={report.data?.school.name ?? 'School performance'}
        description={
          report.data
            ? [report.data.school.code, report.data.school.isActive ? null : 'Inactive school']
                .filter(Boolean)
                .join(' · ') || undefined
            : undefined
        }
        actions={
          report.data && (
            <Button
              leadingIcon={<Share2 aria-hidden="true" />}
              onClick={() => {
                setSharing(true);
              }}
              disabled={!report.data.school.isActive}
            >
              Share with school admins
            </Button>
          )
        }
      />
      {report.isPending && <Skeleton height="var(--space-24)" />}
      {error && (
        <ErrorState
          title={error.kind === 'notFound' ? 'School not found' : 'The report could not be loaded'}
          message={
            error.kind === 'notFound'
              ? 'This school is not part of your organization.'
              : 'Try again in a moment.'
          }
          onRetry={error.kind === 'notFound' ? undefined : () => void report.refetch()}
          retrying={report.isFetching}
        />
      )}
      {report.data && (
        <>
          <SchoolReportView report={report.data} />
          <RecentShares schoolId={schoolId} />
          <ShareDialog
            open={sharing}
            onClose={() => {
              setSharing(false);
            }}
            school={report.data.school}
            filters={filters}
          />
        </>
      )}
    </div>
  );
}

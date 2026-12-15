import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { Spinner } from '@/components/loaders/Spinner';
import { useAttemptTimeline } from '@/hooks/use-admin-support';
import { type TimelineQuery } from '@/types/admin-support';

import { SUPPORT_PATHS } from '../access';
import { AttemptSummary } from '../components/AttemptSummary';
import { SupportFailureView } from '../components/SupportFailure';
import { TimelineFilters } from '../components/TimelineFilters';
import { TimelinePagination } from '../components/TimelinePagination';
import { TimelineView } from '../components/TimelineView';
import {
  checkId,
  describeSupportFailure,
  filtersFromParams,
  filtersToParams,
  invalidIdFailure,
  safeLinks,
  type TimelineFilters as Filters,
} from '../support-model';

import styles from '../AdminSupport.module.css';

/**
 * One attempt's timeline, a page at a time. The filters and the page are kept in the address, so
 * Previous/Next and a shared link keep them, and the full event history is never loaded at once.
 * Everything shown is what the server returned.
 */
export function AttemptTimelinePage() {
  const { attemptId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const checked = checkId(attemptId);
  const id = 'id' in checked ? checked.id : '';
  const filters = useMemo(() => filtersFromParams(params), [params]);

  const query = useMemo<TimelineQuery>(
    () => ({
      attemptId: id,
      page: filters.page,
      limit: filters.limit,
      from: filters.from,
      to: filters.to,
      eventTypes: filters.eventTypes,
    }),
    [id, filters],
  );
  const timeline = useAttemptTimeline(query);

  const update = (next: Partial<Filters>) => {
    setParams(filtersToParams({ ...filters, ...next }));
  };
  const data = timeline.data;
  const filtered = filters.from !== null || filters.to !== null || filters.eventTypes.length > 0;
  const loading = timeline.isFetching;

  return (
    <div className={styles.page}>
      <Link className={styles.back} to={SUPPORT_PATHS.search}>
        <ArrowLeft aria-hidden="true" /> Back to search
      </Link>
      <PageHeader
        title="Attempt timeline"
        description="Events recorded for this attempt, oldest first."
      />
      {id === '' && <SupportFailureView failure={invalidIdFailure('attempt')} />}
      {id !== '' && timeline.isPending && timeline.fetchStatus !== 'idle' && (
        <Spinner label="Loading timeline" />
      )}
      {id !== '' && timeline.isError && !data && (
        <SupportFailureView
          failure={describeSupportFailure(timeline.error, 'attempt')}
          retrying={loading}
          onRetry={() => void timeline.refetch()}
        />
      )}
      {data && (
        <>
          <AttemptSummary attempt={data.attempt} links={safeLinks(data.links)} />
          <TimelineFilters
            // A new key re-reads the address-held values when the filters change from outside.
            key={`${filters.from ?? ''}|${filters.to ?? ''}|${filters.eventTypes.join(',')}`}
            value={filters}
            loading={loading}
            onApply={(next) => {
              update({ ...next, page: 1 });
            }}
          />
          {timeline.isError && (
            <SupportFailureView
              failure={describeSupportFailure(timeline.error, 'attempt')}
              retrying={loading}
              onRetry={() => void timeline.refetch()}
            />
          )}
          <div aria-busy={loading}>
            <TimelineView items={data.items} filtered={filtered} />
          </div>
          <TimelinePagination
            pagination={data.pagination}
            loading={loading}
            onPage={(page) => {
              update({ page });
            }}
            onLimit={(limit) => {
              update({ limit, page: 1 });
            }}
          />
        </>
      )}
    </div>
  );
}

import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { ChartNoAxesCombined } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useCampaignOptions, useCampaigns, useEngagementMetrics } from '@/hooks/use-engagement';
import { normalizeApiError } from '@/services/api/api-error';

import { DashboardFilters } from '../components/DashboardFilters';
import { CampaignTable, ChannelTable } from '../components/MetricsTables';
import { MetricsTiles } from '../components/MetricsTiles';
import { TrendCharts } from '../components/TrendCharts';
import {
  DEFAULT_RANGE_DAYS,
  lastDays,
  readFilters,
  todayIn,
  toMetricsQuery,
  writeFilters,
} from '../dashboard-model';
import { formatDateTime } from '../engagement-labels';
import { DEFAULT_QUERY } from '../list-model';

import styles from '../EngagementCampaigns.module.css';

/** The campaigns offered in the filter: the first 100 by the server's order. */
const FILTER_CAMPAIGNS = { ...DEFAULT_QUERY, pageSize: 100 } as const;

/**
 * Engagement results for a period: key figures, channels, campaigns and a daily trend. Everything
 * is an aggregate computed by the server; there is no student, contact or provider data on this
 * page.
 */
export function EngagementDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const options = useCampaignOptions();
  const campaignList = useCampaigns(FILTER_CAMPAIGNS);
  const timeZone = options.data?.timeZone ?? null;
  const today = useMemo(() => todayIn(timeZone), [timeZone]);
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const query = useMemo(() => toMetricsQuery(filters), [filters]);
  const metrics = useEngagementMetrics(query);
  const data = metrics.data;

  const campaigns = useMemo(() => {
    const byId = new Map<string, string>();
    for (const item of campaignList.data?.items ?? []) byId.set(item.id, item.name);
    for (const row of data?.byCampaign ?? [])
      if (!byId.has(row.campaignId)) byId.set(row.campaignId, row.name);
    return [...byId].map(([value, label]) => ({ value, label }));
  }, [campaignList.data, data]);

  const empty =
    data !== undefined &&
    data.totals.sent === 0 &&
    data.totals.audience === 0 &&
    data.byDay.length === 0;
  const loadError = metrics.isError ? normalizeApiError(metrics.error) : null;
  const zone = data?.timeZone ?? timeZone;
  const shownRange =
    filters.range ??
    (data?.from && data.to
      ? { from: data.from, to: data.to }
      : lastDays(today, DEFAULT_RANGE_DAYS));

  return (
    <div className={styles.page}>
      <PageHeader
        title="Engagement dashboard"
        description="How reminders and messages perform. Figures are totals only: no student details are shown."
      />
      <DashboardFilters
        filters={filters}
        range={shownRange}
        today={today}
        campaigns={campaigns}
        onChange={(next) => {
          setSearchParams(writeFilters(next), { replace: true });
        }}
      />
      {metrics.isPending ? (
        <div className={styles.column} aria-busy="true" aria-label="Loading engagement results">
          <Skeleton height="var(--size-dashboard-card-min)" />
          <Skeleton height="var(--size-dashboard-hero-min)" />
        </div>
      ) : loadError ? (
        <ErrorState
          title="The engagement results could not be loaded"
          message={
            loadError.kind === 'forbidden'
              ? 'You do not have permission to view engagement results.'
              : loadError.kind === 'validation'
                ? 'The server did not accept this period or filter. Change it and try again.'
                : undefined
          }
          onRetry={loadError.kind === 'forbidden' ? undefined : () => void metrics.refetch()}
          retrying={metrics.isFetching}
        />
      ) : data && empty ? (
        <EmptyState
          icon={ChartNoAxesCombined}
          title="No engagement activity in this period"
          description="Nothing was sent for these filters. Try a longer period or clear the filters."
        />
      ) : (
        data && (
          <div className={styles.column} aria-busy={metrics.isFetching}>
            <p className={styles.generated} role="status">
              {`${shownRange.from} to ${shownRange.to}`}
              {zone ? ` (${zone})` : ''}
              {data.generatedAt ? ` · Updated ${formatDateTime(data.generatedAt, zone)}` : ''}
            </p>
            <MetricsTiles totals={data.totals} />
            <ChannelTable rows={data.byChannel} />
            <CampaignTable rows={data.byCampaign} />
            <TrendCharts days={data.byDay} />
          </div>
        )
      )}
    </div>
  );
}

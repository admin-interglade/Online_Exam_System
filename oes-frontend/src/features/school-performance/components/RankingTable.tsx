import { Link, useLocation } from 'react-router';
import { Trophy } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useRankings } from '@/hooks/use-school-performance-queries';
import { filterParams } from '@/services/school-performance/school-performance-service';
import {
  type Metric,
  METRICS,
  type PerformanceOptions,
  type RankingItem,
  type RankStatus,
} from '@/types/school-performance';
import { type Tone } from '@/types/ui';

import { schoolPerformanceDetailPath } from '../paths';
import {
  formatCount,
  formatMetric,
  METRIC_SHORT_LABELS,
  PAGE_SIZES,
  type PerformanceState,
  RANK_STATUS_LABELS,
} from '../performance-model';

import styles from '../SchoolPerformance.module.css';

const STATUS_TONES: Record<RankStatus, Tone> = {
  RANKED: 'success',
  INSUFFICIENT_DATA: 'warning',
  NO_DATA: 'neutral',
  NOT_RANKED: 'neutral',
};

interface RankingTableProps {
  options: PerformanceOptions;
  state: PerformanceState;
  onMetricChange: (metric: Metric) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

/**
 * Schools ranked by one metric. Ties share a rank (1, 1, 3); schools below the minimum sample are
 * listed after the ranked ones without a rank, so a tiny school never tops the list by chance.
 */
export function RankingTable({
  options,
  state,
  onMetricChange,
  onPageChange,
  onPageSizeChange,
}: RankingTableProps) {
  const location = useLocation();
  const params = {
    ...filterParams(state.filters),
    metric: state.metric,
    page: state.page,
    pageSize: state.pageSize,
  };
  const rankings = useRankings(params);
  const info = options.metrics.find((item) => item.metric === state.metric);
  const data = rankings.data;

  const columns: DataTableColumn<RankingItem>[] = [
    {
      id: 'rank',
      header: 'Rank',
      hideable: false,
      align: 'end',
      cell: (item) => (item.rank === null ? '—' : `#${String(item.rank)}`),
    },
    {
      id: 'school',
      header: 'School',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <Link
            className={styles.name}
            to={schoolPerformanceDetailPath(item.school.id, location.search)}
          >
            {item.school.name}
          </Link>
          {item.school.code && <span className={styles.muted}>{item.school.code}</span>}
        </span>
      ),
    },
    {
      id: 'value',
      header: METRIC_SHORT_LABELS[state.metric],
      align: 'end',
      hideable: false,
      cell: (item) => formatMetric(state.metric, item.value),
    },
    {
      id: 'sample',
      header: state.metric === 'PARTICIPATION' ? 'Registrations' : 'Results',
      align: 'end',
      cell: (item) => formatCount(item.sampleSize),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <Badge tone={STATUS_TONES[item.status]} size="sm">
          {RANK_STATUS_LABELS[item.status]}
        </Badge>
      ),
    },
    {
      id: 'appeared',
      header: 'Appeared / registered',
      align: 'end',
      defaultHidden: state.metric !== 'PARTICIPATION',
      cell: (item) =>
        `${formatCount(item.figures.appeared)} / ${formatCount(item.figures.registered)}`,
    },
    {
      id: 'passed',
      header: 'Passed / results',
      align: 'end',
      defaultHidden: state.metric !== 'PASS_RATE',
      cell: (item) => `${formatCount(item.figures.passed)} / ${formatCount(item.figures.results)}`,
    },
  ];

  return (
    <div className={styles.stackLarge}>
      <RadioGroup
        legend="Rank schools by"
        orientation="horizontal"
        options={METRICS.map((metric) => ({ value: metric, label: METRIC_SHORT_LABELS[metric] }))}
        value={state.metric}
        onChange={(value) => {
          onMetricChange(value as Metric);
        }}
        helperText={
          info
            ? `${info.definition} Schools need at least ${String(info.minimumSample)} ${
                state.metric === 'PARTICIPATION' ? 'registrations' : 'results'
              } to be ranked.`
            : undefined
        }
      />
      {data && (
        <p className={styles.muted} aria-live="polite">
          {formatCount(data.rankedSchools)} of {formatCount(data.participatingSchools)}{' '}
          participating schools ranked. Inactive schools are not compared.
        </p>
      )}
      <DataTable
        caption={`Schools ranked by ${METRIC_SHORT_LABELS[state.metric].toLowerCase()}`}
        columns={columns}
        rows={data?.items ?? []}
        getRowId={(item) => item.school.id}
        getRowLabel={(item) => item.school.name}
        loading={rankings.isPending}
        error={rankings.isError ? 'The ranking could not be loaded.' : false}
        onRetry={() => void rankings.refetch()}
        pagination={
          data
            ? {
                page: data.page.page,
                pageSize: data.page.pageSize,
                totalItems: data.page.totalItems,
                onPageChange,
                onPageSizeChange,
                pageSizeOptions: PAGE_SIZES,
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Trophy}
            title="No schools to rank"
            description="Schools appear here once their students register for exams in the chosen period."
          />
        }
      />
    </div>
  );
}

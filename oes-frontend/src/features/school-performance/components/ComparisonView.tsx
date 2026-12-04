import { Link, useLocation } from 'react-router';
import { Columns3 } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useComparison } from '@/hooks/use-school-performance-queries';
import { filterParams } from '@/services/school-performance/school-performance-service';
import {
  type Comparison,
  type PerformanceFilters,
  type PerformanceOptions,
  type Rank,
} from '@/types/school-performance';

import { schoolPerformanceDetailPath } from '../paths';
import {
  formatCount,
  formatMetric,
  formatPercent,
  METRIC_SHORT_LABELS,
  RANK_STATUS_LABELS,
  selectionProblem,
} from '../performance-model';

import styles from '../SchoolPerformance.module.css';

interface ComparisonViewProps {
  options: PerformanceOptions;
  filters: PerformanceFilters;
  schoolIds: readonly string[];
  onSchoolsChange: (schoolIds: string[]) => void;
}

function rankText(rank: Rank): string {
  return rank.rank === null
    ? RANK_STATUS_LABELS[rank.status]
    : `#${String(rank.rank)} of ${String(rank.rankedSchools)}`;
}

function Table({ data }: { data: Comparison }) {
  const location = useLocation();
  return (
    <div className={styles.tableScroll}>
      <table className={styles.table}>
        <caption className="srOnly">Comparison of the selected schools</caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            {data.schools.map((line) => (
              <th scope="col" key={line.school.id}>
                <Link to={schoolPerformanceDetailPath(line.school.id, location.search)}>
                  {line.school.name}
                </Link>
                {!line.school.isActive && <span className={styles.muted}> (inactive)</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.metrics.map((metric) => (
            <tr key={metric.metric}>
              <th scope="row" title={metric.definition}>
                {METRIC_SHORT_LABELS[metric.metric]}
              </th>
              {data.schools.map((line) => {
                const rank = line.ranks[metric.metric];
                return (
                  <td key={line.school.id}>
                    <span className={styles.stack}>
                      <span className={styles.name}>{formatMetric(metric.metric, rank.value)}</span>
                      <span className={styles.muted}>{rankText(rank)}</span>
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <th scope="row">Appeared / registered</th>
            {data.schools.map((line) => (
              <td key={line.school.id}>
                {formatCount(line.figures.appeared)} / {formatCount(line.figures.registered)}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">Passed / results</th>
            {data.schools.map((line) => (
              <td key={line.school.id}>
                {formatCount(line.figures.passed)} / {formatCount(line.figures.results)}
              </td>
            ))}
          </tr>
          {(data.sections ?? []).map((section, index) => (
            <tr key={section}>
              <th scope="row">Section: {section}</th>
              {data.schools.map((line) => (
                <td key={line.school.id}>
                  {formatPercent(line.sections?.cells[index]?.average ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Side-by-side comparison of 2–10 schools on every metric, with each school's rank among all
 * schools. Section averages are added only when one exam is selected in the filters.
 */
export function ComparisonView({
  options,
  filters,
  schoolIds,
  onSchoolsChange,
}: ComparisonViewProps) {
  const problem = selectionProblem(schoolIds.length, options.compare);
  const params = { ...filterParams(filters), schoolIds: schoolIds.join(',') };
  const comparison = useComparison(params, problem === null);

  return (
    <div className={styles.stackLarge}>
      <MultiSelect
        label="Schools to compare"
        placeholder="Choose schools"
        searchable
        clearable
        options={options.schools.map((school) => ({
          value: school.id,
          label: school.isActive ? school.name : `${school.name} (inactive)`,
        }))}
        value={schoolIds}
        onChange={onSchoolsChange}
        helperText={`Choose ${String(options.compare.min)} to ${String(options.compare.max)} schools.`}
        error={schoolIds.length > options.compare.max ? (problem ?? undefined) : undefined}
        className={styles.picker}
      />
      {problem !== null ? (
        <EmptyState icon={Columns3} title="Choose schools" description={problem} />
      ) : comparison.isPending ? (
        <Skeleton height="var(--space-24)" />
      ) : comparison.isError ? (
        <ErrorState
          title="The comparison could not be loaded"
          message="Try again in a moment."
          onRetry={() => void comparison.refetch()}
          retrying={comparison.isFetching}
        />
      ) : (
        <>
          <Table data={comparison.data} />
          {comparison.data.sectionsUnavailable && (
            <p className={styles.muted}>
              Choose one exam in the filters to compare section averages.
            </p>
          )}
        </>
      )}
    </div>
  );
}

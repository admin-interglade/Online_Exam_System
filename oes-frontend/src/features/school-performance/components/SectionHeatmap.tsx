import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Grid3x3 } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Toggle } from '@/components/inputs/Toggle';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSectionHeatmap } from '@/hooks/use-school-performance-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type HeatCell,
  type PerformanceFilters,
  type PerformanceOptions,
  type SectionLine,
} from '@/types/school-performance';
import { cn } from '@/utils/class-names';

import { schoolPerformanceDetailPath } from '../paths';
import { formatCount, formatPercent, heatLevel, NO_DATA } from '../performance-model';

import styles from '../SchoolPerformance.module.css';

const HEAT_CLASSES = {
  none: styles.heatNone,
  0: styles.heat0,
  1: styles.heat1,
  2: styles.heat2,
  3: styles.heat3,
  4: styles.heat4,
} as const;

interface SectionHeatmapProps {
  options: PerformanceOptions;
  filters: PerformanceFilters;
  onSelectExam: (examId: string | null) => void;
}

function Value({ average, students }: { average: number | null; students: number }) {
  return average === null ? (
    <>
      <span aria-hidden="true">{NO_DATA}</span>
      <span className="srOnly">No data</span>
    </>
  ) : (
    <span title={`${formatCount(students)} students`}>{formatPercent(average)}</span>
  );
}

function HeatRow({
  label,
  line,
  plain,
  className,
}: {
  label: React.ReactNode;
  line: SectionLine;
  plain: boolean;
  className?: string;
}) {
  const cell = (key: string, item: Pick<HeatCell, 'average' | 'students'>) => (
    <td key={key} className={cn(styles.heatCell, !plain && HEAT_CLASSES[heatLevel(item.average)])}>
      <Value average={item.average} students={item.students} />
      {plain && <span className={styles.muted}> ({formatCount(item.students)})</span>}
    </td>
  );
  return (
    <tr className={className}>
      <th scope="row">{label}</th>
      {cell('whole', line.whole)}
      {line.cells.map((item) => cell(item.section, item))}
    </tr>
  );
}

/**
 * Section-wise heatmap of ONE exam (sections differ between exams, so they are never mixed):
 * average section percentage per school against the organization. Colour is never the only cue:
 * every cell shows its value, "no data" has its own striped pattern and an accessible name, and
 * a plain table without colours is one switch away.
 */
export function SectionHeatmap({ options, filters, onSelectExam }: SectionHeatmapProps) {
  const location = useLocation();
  const [plain, setPlain] = useState(false);
  const params: Record<string, string> = filters.examId ? { examId: filters.examId } : {};
  if (filters.examId && filters.categoryId) params.categoryId = filters.categoryId;
  const report = useSectionHeatmap(params, filters.examId !== null);

  const picker = (
    <div className={styles.spread}>
      <Select
        label="Exam"
        placeholder="Choose an exam"
        searchable
        clearable
        options={options.exams.map((exam) => ({
          value: exam.id,
          label: `${exam.title} (${exam.code})`,
        }))}
        value={filters.examId}
        onChange={onSelectExam}
        emptyText="No exams yet"
        className={styles.picker}
      />
      {filters.examId && (
        <Toggle
          label="Show as plain table"
          checked={plain}
          onChange={(event) => {
            setPlain(event.target.checked);
          }}
        />
      )}
    </div>
  );

  if (filters.examId === null) {
    return (
      <div className={styles.stackLarge}>
        {picker}
        <EmptyState
          icon={Grid3x3}
          title="Choose an exam"
          description="Sections are compared within one exam at a time, because exams have different sections."
        />
      </div>
    );
  }
  if (report.isPending) {
    return (
      <div className={styles.stackLarge} aria-busy="true">
        {picker}
        <Skeleton height="var(--space-24)" />
      </div>
    );
  }
  if (report.isError) {
    const error = normalizeApiError(report.error);
    return (
      <div className={styles.stackLarge}>
        {picker}
        <ErrorState
          title="Section performance could not be loaded"
          message={
            error.kind === 'validation'
              ? 'This exam does not match the selected category. Change the exam or the category filter.'
              : 'Try again in a moment.'
          }
          onRetry={() => void report.refetch()}
          retrying={report.isFetching}
        />
      </div>
    );
  }

  const data = report.data;
  return (
    <div className={styles.stackLarge}>
      {picker}
      <p className={styles.muted}>
        {data.exam.title} ({data.exam.code}) · {data.exam.level.name} · {data.exam.category.name}.
        Average percentage of each section’s marks, each student counted once (best published
        result). “{NO_DATA}” means no results, which is not the same as 0%.
      </p>
      {data.schools.length === 0 ? (
        <EmptyState
          icon={Grid3x3}
          title="No published results"
          description="Section averages appear once results for this exam are published."
        />
      ) : (
        <>
          {!plain && (
            <div className={styles.heatLegend} aria-hidden="true">
              <span>Lower</span>
              {([0, 1, 2, 3, 4] as const).map((level) => (
                <span key={level} className={cn(styles.legendSwatch, HEAT_CLASSES[level])} />
              ))}
              <span>Higher</span>
              <span className={cn(styles.legendSwatch, styles.heatNone)} />
              <span>No data</span>
            </div>
          )}
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <caption className="srOnly">
                Section-wise performance for {data.exam.title}, average percentage per school
              </caption>
              <thead>
                <tr>
                  <th scope="col">School</th>
                  <th scope="col">Whole exam</th>
                  {data.sections.map((section) => (
                    <th scope="col" key={section}>
                      {section}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <HeatRow
                  label="All schools"
                  line={data.organization}
                  plain={plain}
                  className={styles.orgRow}
                />
                {data.schools.map((line) => (
                  <HeatRow
                    key={line.school.id}
                    label={
                      <Link to={schoolPerformanceDetailPath(line.school.id, location.search)}>
                        {line.school.name}
                        {line.school.isActive ? '' : ' (inactive)'}
                      </Link>
                    }
                    line={line}
                    plain={plain}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

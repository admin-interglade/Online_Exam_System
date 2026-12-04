import { BarChart3, ListChecks } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSectionPerformance } from '@/hooks/use-school-results-queries';
import { reportFilters } from '@/services/school-results/school-results-service';
import {
  type Comparison,
  type SchoolResultsFilters,
  type SchoolResultsOptions,
} from '@/types/school-results';

import { formatDay, formatDifference, formatPercent, NO_DATA } from '../labels';

import styles from '../SchoolResults.module.css';

interface SectionPerformanceViewProps {
  options: SchoolResultsOptions;
  filters: SchoolResultsFilters;
  onSelectExam: (examId: string | null) => void;
}

function differenceClass(value: number | null) {
  if (value === null || value === 0) return styles.neutral;
  return value > 0 ? styles.positive : styles.negative;
}

/** Two bars on the same 0–100 % scale: the school's and the organization's average. */
function Bars({ line }: { line: Comparison }) {
  return (
    <span className={styles.bars} aria-hidden="true">
      <span className={styles.barTrack}>
        <span
          className={styles.barSchool}
          style={{ width: `${String(line.schoolAverage ?? 0)}%` }}
        />
      </span>
      <span className={styles.barTrack}>
        <span
          className={styles.barOverall}
          style={{ width: `${String(line.overallAverage ?? 0)}%` }}
        />
      </span>
    </span>
  );
}

function overallText(line: Comparison) {
  return line.comparison === 'TOO_FEW_RESULTS'
    ? 'Not enough results'
    : formatPercent(line.overallAverage);
}

/**
 * School averages per exam section against the overall (organization-wide) averages for the same
 * exam. Only aggregates are shown; no other school's students or figures are identified.
 */
export function SectionPerformanceView({
  options,
  filters,
  onSelectExam,
}: SectionPerformanceViewProps) {
  const params = reportFilters('SECTION_PERFORMANCE', filters);
  const report = useSectionPerformance(params, filters.examId !== null);
  const examPicker = (
    <Select
      label="Exam to compare"
      placeholder="Choose an exam"
      searchable
      clearable
      options={options.exams.map((exam) => ({
        value: exam.id,
        label: `${exam.title} (${exam.code})`,
      }))}
      value={filters.examId}
      onChange={onSelectExam}
      emptyText="No exams with results yet"
      className={styles.examPicker}
    />
  );

  if (filters.examId === null) {
    return (
      <div className={styles.stackLarge}>
        {examPicker}
        <EmptyState
          icon={ListChecks}
          title="Choose an exam"
          description="Section averages are compared for one exam at a time."
        />
      </div>
    );
  }

  if (report.isPending) {
    return (
      <div className={styles.stackLarge} aria-busy="true">
        {examPicker}
        <Skeleton height="var(--space-24)" />
      </div>
    );
  }

  if (report.isError) {
    return (
      <div className={styles.stackLarge}>
        {examPicker}
        <ErrorState
          title="Section performance could not be loaded"
          message="Try again in a moment."
          onRetry={() => void report.refetch()}
          retrying={report.isFetching}
        />
      </div>
    );
  }

  const data = report.data;
  const hasData = data.totals.schoolStudents > 0;

  return (
    <div className={styles.stackLarge}>
      {examPicker}
      <p className={styles.muted}>
        {data.exam.title} ({data.exam.code}) · {data.exam.level.name} ·{' '}
        {formatDay(data.exam.examDate)}
        {data.grade !== null ? ` · Grade ${String(data.grade)} only` : ''}. Averages are percentages
        of the section’s marks; the difference is in percentage points (school − overall). The
        overall average needs at least {data.minimumComparisonResults} published results from other
        schools.
      </p>
      {!hasData ? (
        <EmptyState
          icon={BarChart3}
          title="No published results for your school"
          description="Section averages appear once results for this exam are published."
        />
      ) : (
        <>
          <div className={styles.summaryGrid}>
            <Card>
              <p className={styles.statLabel}>School average</p>
              <p className={styles.statValue}>{formatPercent(data.totals.schoolAverage)}</p>
              <p className={styles.muted}>{data.totals.schoolStudents} students</p>
            </Card>
            <Card>
              <p className={styles.statLabel}>Overall average</p>
              <p className={styles.statValue}>{overallText(data.totals)}</p>
              <p className={styles.muted}>
                {data.totals.comparison === 'AVAILABLE'
                  ? `${String(data.totals.overallStudents)} students`
                  : 'Too few results to compare'}
              </p>
            </Card>
            <Card>
              <p className={styles.statLabel}>Difference</p>
              <p className={`${styles.statValue} ${differenceClass(data.totals.difference)}`}>
                {formatDifference(data.totals.difference)}
              </p>
              <p className={styles.muted}>percentage points</p>
            </Card>
          </div>
          {data.sections.length === 0 ? (
            <p className={styles.muted}>This exam has no section scores.</p>
          ) : (
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <caption className="srOnly">Section-wise performance</caption>
                <thead>
                  <tr>
                    <th scope="col">Section</th>
                    <th scope="col" className={styles.numeric}>
                      School average
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Overall average
                    </th>
                    <th scope="col" className={styles.numeric}>
                      Difference
                    </th>
                    <th scope="col">
                      <span className={styles.legend}>
                        <span className={styles.legendSchool} aria-hidden="true" /> School
                        <span className={styles.legendOverall} aria-hidden="true" /> Overall
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.sections.map((section) => (
                    <tr key={section.sectionName}>
                      <th scope="row">{section.sectionName}</th>
                      <td className={styles.numeric}>
                        {section.schoolStudents > 0
                          ? formatPercent(section.schoolAverage)
                          : NO_DATA}
                      </td>
                      <td className={styles.numeric}>{overallText(section)}</td>
                      <td className={`${styles.numeric} ${differenceClass(section.difference)}`}>
                        {formatDifference(section.difference)}
                      </td>
                      <td>
                        <Bars line={section} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

import { FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { type ReportingPeriod } from '@/types/admin-dashboard';
import {
  type SchoolDashboardFilters,
  type SchoolDashboardOverview,
} from '@/types/school-admin-dashboard';

import { formatPeriod } from '../../portal-admin/format';
import { countActiveFilters } from '../use-school-dashboard-filters';

import styles from './school-dashboard.module.css';

const DAY_MS = 86_400_000;

/** `days` calendar days ending on `today` (both included). */
function lastDays(today: string, days: number): ReportingPeriod {
  const end = new Date(`${today}T00:00:00Z`).getTime();
  return { from: new Date(end - (days - 1) * DAY_MS).toISOString().slice(0, 10), to: today };
}

const same = (a: ReportingPeriod, b: ReportingPeriod) => a.from === b.from && a.to === b.to;

interface FilterBarProps {
  overview: SchoolDashboardOverview;
  filters: SchoolDashboardFilters;
  onChange: (next: Partial<SchoolDashboardFilters>) => void;
  onReset: () => void;
}

/**
 * Dashboard filters. Each widget sends only the filters its endpoint accepts (the overview lists
 * them), so a filter that does not apply to a section never changes it; the section says so.
 */
export function FilterBar({ overview, filters, onChange, onReset }: FilterBarProps) {
  const { filterOptions: options, defaultPeriod, today } = overview;
  const applied = filters.range ?? defaultPeriod;
  const activeCount = countActiveFilters(filters);
  // The default period is the backend default: keep the URL clean and the cache key shared.
  const selectRange = (next: ReportingPeriod | null) =>
    onChange({ range: next && !same(next, defaultPeriod) ? next : null });

  const exams = options.exams.filter(
    (exam) =>
      (!filters.examLevelId || exam.examLevelId === filters.examLevelId) &&
      (!filters.categoryId || exam.categoryId === filters.categoryId),
  );

  return (
    <Card className={styles.filterCard}>
      <div className={styles.filterGrid}>
        <DateRangeFilter
          label="Exam and payment period"
          className={styles.period}
          value={applied}
          onChange={selectRange}
          maxDays={overview.maxRangeDays}
          max={today}
          presets={[
            { id: 'year', label: 'Last 12 months', range: defaultPeriod },
            { id: '90', label: 'Last 90 days', range: lastDays(today, 90) },
            { id: '30', label: 'Last 30 days', range: lastDays(today, 30) },
          ]}
        />
        <Select
          label="Grade"
          placeholder="All grades"
          clearable
          options={options.grades.map((grade) => ({
            value: String(grade),
            label: `Grade ${grade}`,
          }))}
          value={filters.grade === null ? null : String(filters.grade)}
          onChange={(value) => onChange({ grade: value === null ? null : Number(value) })}
          emptyText="No students yet"
        />
        <Select
          label="Student category"
          placeholder="All categories"
          clearable
          options={options.categories.map((category) => ({
            value: category.id,
            label: category.isActive ? category.name : `${category.name} (inactive)`,
          }))}
          value={filters.categoryId}
          // A selected exam outside the new category would match nothing: clear it.
          onChange={(categoryId) => onChange({ categoryId, examId: null })}
        />
        <Select
          label="Exam level"
          placeholder="All levels"
          clearable
          options={options.examLevels.map((level) => ({ value: level.id, label: level.name }))}
          value={filters.examLevelId}
          onChange={(examLevelId) => onChange({ examLevelId, examId: null })}
        />
        <Select
          label="Exam"
          placeholder="All exams"
          clearable
          options={exams.map((exam) => ({ value: exam.id, label: `${exam.title} (${exam.code})` }))}
          value={filters.examId}
          onChange={(examId) => onChange({ examId })}
          emptyText="No exams match the level and category"
        />
      </div>
      <div className={styles.filterFooter}>
        <p className={styles.muted} aria-live="polite">
          Period: <strong>{formatPeriod(applied)}</strong> ({overview.timeZone}). Each section uses
          the filters that apply to it and lists them under its title.
        </p>
        {activeCount > 0 && (
          <Button
            variant="tertiary"
            size="sm"
            leadingIcon={<FilterX aria-hidden="true" />}
            onClick={onReset}
          >
            Clear filters ({activeCount})
          </Button>
        )}
      </div>
    </Card>
  );
}

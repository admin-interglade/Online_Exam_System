import { FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { type ReportingPeriod } from '@/types/admin-dashboard';
import {
  type OrgDashboardFilters,
  type OrgDashboardOverview,
} from '@/types/organization-dashboard';

import { formatPeriod } from '../../portal-admin/format';
import { countActiveOrgFilters } from '../use-org-dashboard-filters';

import styles from './org-dashboard.module.css';

const DAY_MS = 86_400_000;

function lastDays(today: string, days: number): ReportingPeriod {
  const end = new Date(`${today}T00:00:00Z`).getTime();
  return { from: new Date(end - (days - 1) * DAY_MS).toISOString().slice(0, 10), to: today };
}

const same = (a: ReportingPeriod, b: ReportingPeriod) => a.from === b.from && a.to === b.to;

interface FilterBarProps {
  overview: OrgDashboardOverview;
  filters: OrgDashboardFilters;
  onChange: (next: Partial<OrgDashboardFilters>) => void;
  onReset: () => void;
  /** The school drill-down fixes the school: the school filter is not offered there. */
  showSchool?: boolean;
}

/**
 * Dashboard filters. Each widget sends only the filters its endpoint accepts (the overview lists
 * them), so a filter that does not apply to a section never changes it; the section says so.
 * Combinations that would match nothing are prevented: the exam list follows the chosen level
 * and category, and changing either clears a selected exam.
 */
export function FilterBar({
  overview,
  filters,
  onChange,
  onReset,
  showSchool = true,
}: FilterBarProps) {
  const { filterOptions: options, defaultPeriod, today } = overview;
  const applied = filters.range ?? defaultPeriod;
  const activeCount = countActiveOrgFilters(showSchool ? filters : { ...filters, schoolId: null });
  const selectRange = (next: ReportingPeriod | null) =>
    onChange({ range: next && !same(next, defaultPeriod) ? next : null });

  const exams = options.exams.filter(
    (exam) =>
      (!filters.examLevelId || exam.examLevelId === filters.examLevelId) &&
      (!filters.categoryId || exam.categoryId === filters.categoryId),
  );
  const cycle = overview.filters.examCycle;

  return (
    <Card className={styles.filterCard}>
      <div className={styles.filterGrid}>
        <DateRangeFilter
          label="Reporting period"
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
        {showSchool && (
          <Select
            label="School"
            placeholder="All schools"
            clearable
            searchable
            options={options.schools.map((school) => ({
              value: school.id,
              label: `${school.name}${school.code ? ` (${school.code})` : ''}${
                school.isActive ? '' : ' (inactive)'
              }`,
            }))}
            value={filters.schoolId}
            onChange={(schoolId) => onChange({ schoolId })}
            emptyText="No schools yet"
          />
        )}
        <Select
          label="Student category"
          placeholder="All categories"
          clearable
          options={options.categories.map((category) => ({
            value: category.id,
            label: category.isActive ? category.name : `${category.name} (inactive)`,
          }))}
          value={filters.categoryId}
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
          searchable
          options={exams.map((exam) => ({ value: exam.id, label: `${exam.title} (${exam.code})` }))}
          value={filters.examId}
          onChange={(examId) => onChange({ examId })}
          emptyText="No exams match the level and category"
        />
        <Select
          label="Exam cycle"
          placeholder={cycle.available ? 'All cycles' : 'Not available yet'}
          options={[]}
          value={null}
          onChange={() => undefined}
          disabled={!cycle.available}
          helperText={
            cycle.available ? undefined : 'Exams are not grouped into cycles yet. Use the period.'
          }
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

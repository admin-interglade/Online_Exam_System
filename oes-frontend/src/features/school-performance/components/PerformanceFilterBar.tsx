import { useState } from 'react';
import { Filter, FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { type PerformanceFilters, type PerformanceOptions } from '@/types/school-performance';

import { countActiveFilters, formatDay, NO_FILTERS, validatePeriod } from '../performance-model';

import styles from '../SchoolPerformance.module.css';

interface PerformanceFilterBarProps {
  options: PerformanceOptions;
  filters: PerformanceFilters;
  onApply: (filters: PerformanceFilters) => void;
}

/**
 * Filters shared by every view. Changes are drafted and applied together, so choosing several
 * filters makes one request. The exam cycle filter is not offered: exams are not grouped into
 * cycles yet (the backend says so in its options), and it is never faked.
 */
export function PerformanceFilterBar({ options, filters, onApply }: PerformanceFilterBarProps) {
  const [draft, setDraft] = useState(filters);
  const [error, setError] = useState<string | null>(null);
  // Keep the draft in step when the URL changes from elsewhere (back button, reset).
  const [shown, setShown] = useState(filters);
  if (shown !== filters) {
    setShown(filters);
    setDraft(filters);
    setError(null);
  }

  const change = (next: Partial<PerformanceFilters>) => {
    setDraft({ ...draft, ...next });
    setError(null);
  };
  const exams = options.exams.filter(
    (exam) =>
      (!draft.examLevelId || exam.examLevelId === draft.examLevelId) &&
      (!draft.categoryId || exam.categoryId === draft.categoryId),
  );
  const active = countActiveFilters(filters);

  return (
    <Card>
      <form
        aria-label="Filter school performance"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validatePeriod(draft, options.maxRangeDays);
          setError(problem);
          if (!problem) onApply(draft);
        }}
      >
        <div className={styles.filterGrid}>
          <DatePicker
            label="Exams from"
            value={draft.from}
            max={options.today}
            onChange={(from) => {
              change({ from });
            }}
          />
          <DatePicker
            label="Exams to"
            value={draft.to}
            max={options.today}
            onChange={(to) => {
              change({ to });
            }}
            error={error ?? undefined}
          />
          <Select
            label="Category"
            placeholder="All categories"
            clearable
            options={options.categories.map((category) => ({
              value: category.id,
              label: category.name,
            }))}
            value={draft.categoryId}
            // An exam of another category would match nothing: clear it.
            onChange={(categoryId) => {
              change({ categoryId, examId: null });
            }}
          />
          <Select
            label="Exam level"
            placeholder="All levels"
            clearable
            options={options.examLevels.map((level) => ({ value: level.id, label: level.name }))}
            value={draft.examLevelId}
            onChange={(examLevelId) => {
              change({ examLevelId, examId: null });
            }}
          />
          <Select
            label="Exam"
            placeholder="All exams"
            clearable
            searchable
            options={exams.map((exam) => ({
              value: exam.id,
              label: `${exam.title} (${exam.code})`,
            }))}
            value={draft.examId}
            onChange={(examId) => {
              change({ examId });
            }}
            emptyText="No exams for these filters"
          />
        </div>
        <div className={styles.filterFooter}>
          <p className={styles.muted}>
            Exams that started{' '}
            {filters.from && filters.to
              ? `${formatDay(filters.from)} – ${formatDay(filters.to)}`
              : `${formatDay(options.defaultPeriod.from)} – ${formatDay(options.defaultPeriod.to)} (last 365 days)`}
            , in {options.timeZone}. Exam cycle filter: not available yet.
          </p>
          <div className={styles.inline}>
            {active > 0 && (
              <Button
                variant="tertiary"
                leadingIcon={<FilterX aria-hidden="true" />}
                onClick={() => {
                  setDraft(NO_FILTERS);
                  onApply(NO_FILTERS);
                }}
              >
                Clear filters ({active})
              </Button>
            )}
            <Button type="submit" variant="secondary" leadingIcon={<Filter aria-hidden="true" />}>
              Apply filters
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

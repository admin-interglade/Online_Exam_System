import { Select } from '@/components/inputs/Select';
import { type Option } from '@/types/ui';

import { type CalendarFilters, SORT_OPTIONS, type SortOrder } from './calendar-view';

import styles from './ExamCalendar.module.css';

export interface ExamCalendarFiltersProps {
  filters: CalendarFilters;
  levelOptions: Option[];
  categoryOptions: Option[];
  onChange: (next: CalendarFilters) => void;
}

function isSortOrder(value: string | null): value is SortOrder {
  return SORT_OPTIONS.some((option) => option.value === value);
}

/** Level/category filters (built from the published data) and chronological sort. */
export function ExamCalendarFilters({
  filters,
  levelOptions,
  categoryOptions,
  onChange,
}: ExamCalendarFiltersProps) {
  return (
    <div role="group" aria-label="Filter and sort examinations" className={styles.toolbar}>
      {levelOptions.length > 1 && (
        <Select
          label="Exam level"
          name="level"
          options={levelOptions}
          value={filters.levelId}
          placeholder="All levels"
          clearable
          onChange={(levelId) => {
            onChange({ ...filters, levelId });
          }}
        />
      )}
      {categoryOptions.length > 0 && (
        <Select
          label="Category"
          name="category"
          options={categoryOptions}
          value={filters.categoryId}
          placeholder="All categories"
          clearable
          onChange={(categoryId) => {
            onChange({ ...filters, categoryId });
          }}
        />
      )}
      <Select
        label="Sort by"
        name="sort"
        options={SORT_OPTIONS}
        value={filters.sort}
        onChange={(sort) => {
          if (isSortOrder(sort)) onChange({ ...filters, sort });
        }}
      />
    </div>
  );
}

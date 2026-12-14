import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';

import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

import styles from '../MyExams.module.css';

export interface ExamFilterValues {
  level: string | null;
  examCycle: string | null;
  q: string | null;
}

export interface ExamFiltersProps {
  levels: readonly { level: string; levelName: string }[];
  /** Cycles the backend offers; the filter is hidden when there are none. */
  examCycles: readonly string[];
  value: ExamFilterValues;
  onChange: (changes: Partial<ExamFilterValues>) => void;
  disabled?: boolean;
}

/** Level, exam cycle (where configured) and a name search, debounced before it reaches the URL. */
export function ExamFilters({ levels, examCycles, value, onChange, disabled }: ExamFiltersProps) {
  const [search, setSearch] = useState(value.q ?? '');
  const [shownQ, setShownQ] = useState(value.q);
  const debounced = useDebouncedValue(search.trim());

  // Another source (Back, a reset) changed the URL: show its value. Our own debounced change
  // arrives equal to `debounced` and leaves what is being typed alone.
  if (value.q !== shownQ) {
    setShownQ(value.q);
    if ((value.q ?? '') !== debounced) setSearch(value.q ?? '');
  }

  useEffect(() => {
    const next = debounced === '' ? null : debounced;
    if (next !== value.q) onChange({ q: next });
    // Only a settled search term triggers a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  return (
    <div className={styles.filters} role="search" aria-label="Filter exams">
      <Select
        label="Exam level"
        options={levels.map((level) => ({ value: level.level, label: level.levelName }))}
        value={value.level}
        onChange={(level) => onChange({ level })}
        placeholder="All levels"
        clearable
        disabled={disabled}
      />
      {examCycles.length > 0 ? (
        <Select
          label="Exam cycle"
          options={examCycles.map((cycle) => ({ value: cycle, label: cycle }))}
          value={value.examCycle}
          onChange={(examCycle) => onChange({ examCycle })}
          placeholder="All cycles"
          clearable
          disabled={disabled}
        />
      ) : null}
      <TextInput
        label="Search by exam name"
        type="search"
        value={search}
        maxLength={100}
        prefix={<Search aria-hidden="true" />}
        onChange={(event) => setSearch(event.target.value)}
      />
    </div>
  );
}

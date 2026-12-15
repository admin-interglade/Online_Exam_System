import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  type Difficulty,
  type QuestionBankOptions,
  type QuestionBankQuery,
  type ReviewStatus,
} from '@/types/question-bank';

import { DIFFICULTY_LABEL, STATUS_LABEL } from '../labels';

import styles from '../QuestionBank.module.css';

const ALL_STATUSES = 'ALL';

export interface QuestionFiltersProps {
  query: QuestionBankQuery;
  options: QuestionBankOptions | undefined;
  summary: string;
  filtered: boolean;
  onChange: (changes: Partial<QuestionBankQuery>) => void;
  onClear: () => void;
}

/** Search and filters of the question list. The values live in the URL (via `onChange`). */
export function QuestionFilters({
  query,
  options,
  summary,
  filtered,
  onChange,
  onClear,
}: QuestionFiltersProps) {
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);
  useEffect(() => {
    if (debounced !== query.q) onChange({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const counts = options?.statusCounts;
  const statusOption = (status: ReviewStatus) => ({
    value: status,
    label: counts ? `${STATUS_LABEL[status]} (${String(counts[status])})` : STATUS_LABEL[status],
  });

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        <TextInput
          label="Search"
          type="search"
          placeholder="Question text"
          prefix={<Search aria-hidden="true" />}
          maxLength={200}
          value={searchText}
          onChange={(event) => {
            setSearchText(event.target.value);
          }}
        />
        <Select
          label="Review status"
          options={[
            { value: ALL_STATUSES, label: 'All statuses' },
            ...(options?.reviewStatuses ?? []).map(statusOption),
          ]}
          value={query.reviewStatus ?? ALL_STATUSES}
          onChange={(value) => {
            onChange({
              reviewStatus:
                value === null || value === ALL_STATUSES ? null : (value as ReviewStatus),
            });
          }}
        />
        <Select
          label="Category"
          options={(options?.categories ?? []).map((item) => ({
            value: item.id,
            label: item.name,
          }))}
          value={query.categoryId}
          placeholder="All categories"
          clearable
          onChange={(value) => {
            onChange({ categoryId: value });
          }}
        />
        <Select
          label="Level"
          options={(options?.examLevels ?? []).map((item) => ({
            value: item.id,
            label: item.name,
          }))}
          value={query.examLevelId}
          placeholder="All levels"
          clearable
          onChange={(value) => {
            onChange({ examLevelId: value, usableAtLevelId: null });
          }}
        />
        <Select
          label="Difficulty"
          options={(options?.difficulties ?? []).map((item) => ({
            value: item,
            label: DIFFICULTY_LABEL[item],
          }))}
          value={query.difficulty}
          placeholder="Any difficulty"
          clearable
          onChange={(value) => {
            onChange({ difficulty: value as Difficulty | null });
          }}
        />
        <Select
          label="Topic"
          options={(options?.topics ?? []).map((item) => ({ value: item, label: item }))}
          value={query.topic}
          placeholder="Any topic"
          clearable
          onChange={(value) => {
            onChange({ topic: value });
          }}
        />
      </div>
      <div className={styles.toolbarFooter}>
        <span className={styles.muted} role="status">
          {summary}
        </span>
        {filtered && (
          <Button variant="link" onClick={onClear}>
            Show the review queue
          </Button>
        )}
      </div>
    </div>
  );
}

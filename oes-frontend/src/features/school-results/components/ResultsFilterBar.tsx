import { useState } from 'react';
import { Filter, FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import {
  QUALIFICATION_STATUSES,
  RESULT_STATUSES,
  type SchoolResultsFilters,
  type SchoolResultsOptions,
} from '@/types/school-results';

import { QUALIFICATION_LABELS, RESULT_LABELS } from '../labels';
import { countActiveFilters, NO_FILTERS, validateDraft } from '../results-model';

import styles from '../SchoolResults.module.css';

interface ResultsFilterBarProps {
  options: SchoolResultsOptions;
  filters: SchoolResultsFilters;
  onApply: (filters: SchoolResultsFilters) => void;
}

/**
 * Filters shared by every section. Changes are drafted and applied together with "Apply filters",
 * so choosing several filters makes one request. Each section uses the filters that apply to it
 * and says which ones under its title.
 */
export function ResultsFilterBar({ options, filters, onApply }: ResultsFilterBarProps) {
  const [draft, setDraft] = useState(filters);
  const [error, setError] = useState<string | null>(null);
  // Keep the draft in step when the URL changes from elsewhere (back button, reset).
  const [shown, setShown] = useState(filters);
  if (shown !== filters) {
    setShown(filters);
    setDraft(filters);
    setError(null);
  }

  const change = (next: Partial<SchoolResultsFilters>) => {
    setDraft({ ...draft, ...next });
    setError(null);
  };
  const exams = options.exams.filter(
    (exam) => !draft.examLevelId || exam.examLevelId === draft.examLevelId,
  );
  const active = countActiveFilters(filters);

  return (
    <Card className={styles.filterCard}>
      <form
        aria-label="Filter results"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validateDraft(draft);
          setError(problem);
          if (!problem) onApply(draft);
        }}
      >
        <div className={styles.filterGrid}>
          <Select
            label="Exam level"
            placeholder="All levels"
            clearable
            options={options.examLevels.map((level) => ({ value: level.id, label: level.name }))}
            value={draft.examLevelId}
            // A selected exam at another level would match nothing: clear it.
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
            emptyText="No exams with results at this level"
          />
          <Select
            label="Grade"
            placeholder="All grades"
            clearable
            options={options.grades.map((grade) => ({
              value: String(grade),
              label: `Grade ${String(grade)}`,
            }))}
            value={draft.grade === null ? null : String(draft.grade)}
            onChange={(value) => {
              change({ grade: value === null ? null : Number(value) });
            }}
            emptyText="No students yet"
          />
          <DatePicker
            label="Exam date from"
            value={draft.from}
            max={options.today}
            onChange={(from) => {
              change({ from });
            }}
          />
          <DatePicker
            label="Exam date to"
            value={draft.to}
            max={options.today}
            onChange={(to) => {
              change({ to });
            }}
            error={error ?? undefined}
          />
          <Select
            label="Result status"
            placeholder="All results"
            clearable
            options={RESULT_STATUSES.map((status) => ({
              value: status,
              label: RESULT_LABELS[status],
            }))}
            value={draft.resultStatus}
            onChange={(value) => {
              change({ resultStatus: value as SchoolResultsFilters['resultStatus'] });
            }}
          />
          <Select
            label="Qualification status"
            placeholder="Any qualification"
            clearable
            options={QUALIFICATION_STATUSES.map((status) => ({
              value: status,
              label: QUALIFICATION_LABELS[status],
            }))}
            value={draft.qualificationStatus}
            onChange={(value) => {
              change({ qualificationStatus: value as SchoolResultsFilters['qualificationStatus'] });
            }}
          />
        </div>
        <div className={styles.filterFooter}>
          <p className={styles.muted}>
            Exam dates are in {options.timeZone}. Only published results show marks.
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

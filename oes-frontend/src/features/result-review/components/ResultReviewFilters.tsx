import { type SyntheticEvent, useState } from 'react';
import { Search } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import {
  FLAG_SEVERITIES,
  QUALIFICATION_STATUSES,
  REVIEW_STATUSES,
  type ReviewListQuery,
  type ReviewOptions,
} from '@/types/result-review';

import {
  activeFilterCount,
  formatCount,
  QUALIFICATION_LABELS,
  REVIEW_STATUS_LABELS,
  SEVERITY_LABELS,
} from '../review-model';

import styles from '../ResultReview.module.css';

interface ResultReviewFiltersProps {
  readonly query: ReviewListQuery;
  /** Null while the options load or when they could not be loaded. */
  readonly options: ReviewOptions | null;
  readonly totalItems: number | null;
  readonly onChange: (patch: Partial<ReviewListQuery>) => void;
  readonly onReset: () => void;
}

interface TextDraft {
  readonly search: string;
  readonly min: string;
  readonly max: string;
}

const draftOf = (query: ReviewListQuery): TextDraft => ({
  search: query.search,
  min: query.minPercentage === null ? '' : String(query.minPercentage),
  max: query.maxPercentage === null ? '' : String(query.maxPercentage),
});

/** A Select value narrowed to the allowed choices (anything else is "no filter"). */
const pickFrom =
  <T extends string>(allowed: readonly T[]) =>
  (value: string | null): T | null =>
    value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;

function percentage(value: string): number | null | 'invalid' {
  if (value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100 ? number : 'invalid';
}

/**
 * Server-side filters of the review list. Choices apply at once; the search and the percentage
 * range apply on "Apply" (or Enter), so typing does not send a request per key.
 */
export function ResultReviewFilters({
  query,
  options,
  totalItems,
  onChange,
  onReset,
}: ResultReviewFiltersProps) {
  const [draft, setDraft] = useState<TextDraft>(() => draftOf(query));
  const [synced, setSynced] = useState(query);
  const [rangeError, setRangeError] = useState<string | undefined>();

  // The URL changed (reset, back button): show its values.
  if (synced !== query) {
    setSynced(query);
    setDraft(draftOf(query));
  }

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const min = percentage(draft.min);
    const max = percentage(draft.max);
    if (min === 'invalid' || max === 'invalid') {
      setRangeError('Enter a percentage from 0 to 100.');
      return;
    }
    if (min !== null && max !== null && min > max) {
      setRangeError('The minimum must not be above the maximum.');
      return;
    }
    setRangeError(undefined);
    onChange({ search: draft.search.trim(), minPercentage: min, maxPercentage: max });
  };

  const active = activeFilterCount(query);

  return (
    <form className={styles.filters} role="search" aria-label="Filter results" onSubmit={submit}>
      <div className={styles.filterGrid}>
        <TextInput
          label="Student or attempt"
          placeholder="Name, email or attempt id"
          value={draft.search}
          maxLength={100}
          onChange={(event) => setDraft({ ...draft, search: event.target.value })}
        />
        <Select
          label="Review status"
          clearable
          placeholder="All statuses"
          value={query.status}
          options={REVIEW_STATUSES.map((status) => ({
            value: status,
            label: REVIEW_STATUS_LABELS[status],
          }))}
          onChange={(value) => onChange({ status: pickFrom(REVIEW_STATUSES)(value) })}
        />
        <Select
          label="Proctoring flags"
          clearable
          placeholder="All attempts"
          value={query.flagged}
          options={[
            { value: 'true', label: 'Needs review' },
            { value: 'false', label: 'No review needed' },
          ]}
          onChange={(value) => onChange({ flagged: pickFrom(['true', 'false'] as const)(value) })}
        />
        <Select
          label="Flag severity"
          clearable
          placeholder="Any severity"
          value={query.severity}
          options={FLAG_SEVERITIES.map((severity) => ({
            value: severity,
            label: SEVERITY_LABELS[severity],
          }))}
          onChange={(value) => onChange({ severity: pickFrom(FLAG_SEVERITIES)(value) })}
        />
        <Select
          label="Category"
          clearable
          searchable
          placeholder={options ? 'All categories' : 'Loading…'}
          disabled={!options}
          value={query.categoryId}
          options={(options?.categories ?? []).map((category) => ({
            value: category.id,
            label: `${category.name} (${formatCount(category.count)})`,
          }))}
          onChange={(value) => onChange({ categoryId: value })}
        />
        <Select
          label="School"
          clearable
          searchable
          placeholder={options ? 'All schools' : 'Loading…'}
          disabled={!options}
          value={query.schoolId}
          options={(options?.schools ?? []).map((school) => ({
            value: school.id,
            label: `${school.name} (${formatCount(school.count)})`,
          }))}
          onChange={(value) => onChange({ schoolId: value })}
        />
        <Select
          label="Qualification"
          clearable
          placeholder="Any qualification"
          value={query.qualificationStatus}
          options={QUALIFICATION_STATUSES.map((status) => ({
            value: status,
            label: QUALIFICATION_LABELS[status],
          }))}
          onChange={(value) =>
            onChange({ qualificationStatus: pickFrom(QUALIFICATION_STATUSES)(value) })
          }
        />
        <TextInput
          label="Minimum %"
          inputMode="decimal"
          value={draft.min}
          error={rangeError}
          onChange={(event) => setDraft({ ...draft, min: event.target.value })}
        />
        <TextInput
          label="Maximum %"
          inputMode="decimal"
          value={draft.max}
          onChange={(event) => setDraft({ ...draft, max: event.target.value })}
        />
      </div>
      <div className={styles.filterSummary}>
        <span aria-live="polite">
          {totalItems === null ? '' : `${formatCount(totalItems)} attempts match`}
          {active > 0 ? ` · ${formatCount(active)} filter${active === 1 ? '' : 's'} applied` : ''}
        </span>
        <div className={styles.actions}>
          {active > 0 && (
            <Button variant="tertiary" size="sm" onClick={onReset}>
              Clear filters
            </Button>
          )}
          <Button type="submit" size="sm" leadingIcon={<Search aria-hidden="true" />}>
            Apply
          </Button>
        </div>
      </div>
    </form>
  );
}

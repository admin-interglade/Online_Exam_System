import { type SyntheticEvent, useId, useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { cn } from '@/utils/class-names';

import { type DateRange, validateDateRange } from './date-range';
import { DatePicker } from './DatePicker';

import styles from './DateRangeFilter.module.css';

export interface DateRangePreset {
  id: string;
  label: string;
  range: DateRange;
}

export interface DateRangeFilterProps {
  /** Accessible name of the filter group, e.g. "Reporting period". */
  label: string;
  /** The applied range; `null` = the default (usually the first preset). */
  value: DateRange | null;
  onChange: (value: DateRange | null) => void;
  presets: readonly DateRangePreset[];
  /** Longest allowed custom range, in days (both ends included). */
  maxDays?: number;
  /** Latest selectable day (ISO), e.g. today. */
  max?: string;
  disabled?: boolean;
  className?: string;
}

const sameRange = (a: DateRange | null, b: DateRange | null) =>
  a !== null && b !== null && a.from === b.from && a.to === b.to;

/**
 * Quick periods plus a custom start/end range. A custom range is applied only with the Apply
 * button, so typing a date never fires a request per keystroke; the end must not be before the
 * start and the span must fit `maxDays`.
 */
export function DateRangeFilter({
  label,
  value,
  onChange,
  presets,
  maxDays,
  max,
  disabled = false,
  className,
}: DateRangeFilterProps) {
  const id = useId();
  const activePreset = presets.find((preset) => sameRange(preset.range, value));
  const isCustom = value !== null && !activePreset;
  const [editing, setEditing] = useState(isCustom);
  const [draft, setDraft] = useState<{ from: string | null; to: string | null }>({
    from: value?.from ?? null,
    to: value?.to ?? null,
  });
  const [error, setError] = useState<string | undefined>();

  const pickPreset = (preset: DateRangePreset) => {
    setEditing(false);
    setError(undefined);
    onChange(preset.range);
  };

  const apply = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = validateDateRange(draft, maxDays);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(undefined);
    if (!sameRange(result.range, value)) onChange(result.range);
  };

  return (
    <div role="group" aria-label={label} className={cn(styles.filter, className)}>
      <div className={styles.presets}>
        {presets.map((preset) => (
          <Button
            key={preset.id}
            size="sm"
            variant={activePreset?.id === preset.id && !editing ? 'primary' : 'secondary'}
            aria-pressed={activePreset?.id === preset.id && !editing}
            disabled={disabled}
            onClick={() => pickPreset(preset)}
          >
            {preset.label}
          </Button>
        ))}
        <Button
          size="sm"
          variant={editing || isCustom ? 'primary' : 'secondary'}
          aria-pressed={editing || isCustom}
          aria-expanded={editing}
          aria-controls={`${id}-custom`}
          disabled={disabled}
          onClick={() => setEditing((open) => !open)}
        >
          Custom range
        </Button>
      </div>
      {editing && (
        <form id={`${id}-custom`} className={styles.custom} onSubmit={apply} noValidate>
          <DatePicker
            label="Start date"
            value={draft.from}
            max={max}
            onChange={(from) => setDraft((current) => ({ ...current, from }))}
            weekStartsOn={1}
            disabled={disabled}
          />
          <DatePicker
            label="End date"
            value={draft.to}
            min={draft.from ?? undefined}
            max={max}
            onChange={(to) => setDraft((current) => ({ ...current, to }))}
            weekStartsOn={1}
            error={error}
            disabled={disabled}
          />
          <Button type="submit" size="md" disabled={disabled} className={styles.apply}>
            Apply
          </Button>
        </form>
      )}
    </div>
  );
}

import { useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { MultiSelect } from '@/components/inputs/MultiSelect';
import { TextInput } from '@/components/inputs/TextInput';

import {
  EVENT_TYPE_OPTIONS,
  isoToLocalInput,
  localInputToIso,
  rangeProblem,
  type TimelineFilters as Filters,
} from '../support-model';

import styles from '../AdminSupport.module.css';

/**
 * From/to time and event types. The filters are applied together with the Apply button, so a
 * half-typed range never fires a request; applying always returns to the first page.
 */
export function TimelineFilters({
  value,
  loading,
  onApply,
}: {
  value: Filters;
  loading: boolean;
  onApply: (next: Pick<Filters, 'from' | 'to' | 'eventTypes'>) => void;
}) {
  const [from, setFrom] = useState(isoToLocalInput(value.from));
  const [to, setTo] = useState(isoToLocalInput(value.to));
  const [types, setTypes] = useState<string[]>(value.eventTypes);
  const [error, setError] = useState<string | undefined>(undefined);

  const apply = () => {
    const fromIso = localInputToIso(from);
    const toIso = localInputToIso(to);
    const problem = rangeProblem(fromIso, toIso);
    if (problem) {
      setError(problem);
      return;
    }
    setError(undefined);
    onApply({ from: fromIso, to: toIso, eventTypes: types });
  };

  const reset = () => {
    setFrom('');
    setTo('');
    setTypes([]);
    setError(undefined);
    onApply({ from: null, to: null, eventTypes: [] });
  };

  return (
    <form
      className={styles.toolbar}
      aria-label="Timeline filters"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <TextInput
        label="From"
        type="datetime-local"
        value={from}
        error={error}
        onChange={(event) => {
          setFrom(event.target.value);
        }}
      />
      <TextInput
        label="To"
        type="datetime-local"
        value={to}
        onChange={(event) => {
          setTo(event.target.value);
        }}
      />
      <MultiSelect
        label="Event type"
        placeholder="All events"
        options={EVENT_TYPE_OPTIONS}
        value={types}
        onChange={setTypes}
        clearable
        searchable
      />
      <Button type="submit" loading={loading}>
        Apply filters
      </Button>
      <Button variant="tertiary" disabled={loading} onClick={reset}>
        Clear
      </Button>
    </form>
  );
}

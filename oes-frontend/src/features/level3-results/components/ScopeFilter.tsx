import { Select } from '@/components/inputs/Select';
import { useSlots, useVenues } from '@/hooks/use-level-3';

import { formatDay } from '../level3-results-model';

export interface Scope {
  readonly venueId: string | null;
  readonly slotId: string | null;
}

/**
 * Venue and slot pickers shared by the attendance and result tabs. Choosing a venue clears the
 * slot, because a slot belongs to one venue.
 */
export function ScopeFilter({
  examId,
  scope,
  onChange,
}: {
  examId: string;
  scope: Scope;
  onChange: (scope: Scope) => void;
}) {
  const venues = useVenues(examId);
  const slots = useSlots(examId, scope.venueId);
  return (
    <>
      <Select
        label="Venue"
        placeholder="All venues"
        clearable
        options={(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name }))}
        value={scope.venueId}
        onChange={(venueId) => {
          onChange({ venueId, slotId: null });
        }}
      />
      <Select
        label="Slot"
        placeholder={scope.venueId ? 'All slots' : 'Choose a venue first'}
        clearable
        disabled={!scope.venueId}
        options={(slots.data ?? []).map((slot) => ({
          value: slot.id,
          label: `${formatDay(slot.examDate)} ${slot.startTime}–${slot.endTime}`,
        }))}
        value={scope.slotId}
        onChange={(slotId) => {
          onChange({ venueId: scope.venueId, slotId });
        }}
      />
    </>
  );
}

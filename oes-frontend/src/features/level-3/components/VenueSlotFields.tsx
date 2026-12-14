import { Select } from '@/components/inputs/Select';
import { useSlots, useVenues } from '@/hooks/use-level-3';

import { formatDay, formatTimeRange } from '../level-3-model';

/** A venue and slot picker. Only active venues and slots are offered; the server re-checks. */
export function VenueSlotFields({
  examId,
  venueId,
  slotId,
  onChange,
  errors = {},
}: {
  examId: string;
  venueId: string | null;
  slotId: string | null;
  onChange: (value: { venueId: string | null; slotId: string | null }) => void;
  errors?: { venueId?: string; slotId?: string };
}) {
  const venues = useVenues(examId);
  const slots = useSlots(examId, venueId);
  const venueOptions = (venues.data ?? [])
    .filter((venue) => venue.status === 'ACTIVE')
    .map((venue) => ({
      value: venue.id,
      label: `${venue.name} (${venue.city}) · ${String(venue.availableCapacity)} free`,
    }));
  const slotOptions = (slots.data ?? [])
    .filter((slot) => slot.status === 'ACTIVE')
    .map((slot) => ({
      value: slot.id,
      label: `${formatDay(slot.examDate)} ${formatTimeRange(slot.startTime, slot.endTime)} · ${String(slot.availableCapacity)} free`,
    }));
  return (
    <>
      <Select
        label="Venue"
        required
        options={venueOptions}
        value={venueId}
        placeholder="Choose a venue"
        error={errors.venueId}
        onChange={(value) => {
          onChange({ venueId: value, slotId: null });
        }}
      />
      <Select
        label="Slot"
        required
        options={slotOptions}
        value={slotId}
        placeholder={venueId ? 'Choose a slot' : 'Choose a venue first'}
        disabled={!venueId}
        error={errors.slotId}
        onChange={(value) => {
          onChange({ venueId, slotId: value });
        }}
      />
    </>
  );
}

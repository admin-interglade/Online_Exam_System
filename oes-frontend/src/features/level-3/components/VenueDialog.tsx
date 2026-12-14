import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCreateVenue, useUpdateVenue } from '@/hooks/use-level-3';
import { useNotify } from '@/hooks/use-notify';
import { type Venue } from '@/types/level-3';

import {
  describeLevel3Failure,
  EMPTY_VENUE,
  type Level3Failure,
  toVenueInput,
  validateVenue,
  type VenueErrors,
  type VenueValues,
} from '../level-3-model';

import styles from '../Level3.module.css';

const fromVenue = (venue: Venue): VenueValues => ({
  name: venue.name,
  address: venue.address,
  city: venue.city,
  state: venue.state,
  pincode: venue.pincode,
  capacity: String(venue.capacity),
  contactPerson: venue.contactPerson ?? '',
  contactNumber: venue.contactNumber ?? '',
  contactEmail: venue.contactEmail ?? '',
  status: venue.status,
});

/** Creates a venue, or edits one. The server also checks capacity against who is allocated. */
export function VenueDialog({
  examId,
  venue,
  onClose,
}: {
  examId: string;
  venue: Venue | null;
  onClose: () => void;
}) {
  const create = useCreateVenue(examId);
  const update = useUpdateVenue(examId);
  const notify = useNotify();
  const [values, setValues] = useState<VenueValues>(venue ? fromVenue(venue) : EMPTY_VENUE);
  const [errors, setErrors] = useState<VenueErrors>({});
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const pending = create.isPending || update.isPending;

  const set = <K extends keyof VenueValues>(field: K, value: VenueValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const text = (field: keyof VenueValues, label: string, extra: { required?: boolean } = {}) => (
    <TextInput
      label={label}
      required={extra.required}
      value={values[field]}
      error={errors[field]}
      onChange={(event) => {
        set(field, event.target.value);
      }}
    />
  );

  const submit = () => {
    if (pending) return;
    const found = validateVenue(values, venue?.allocatedCount ?? 0);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure(null);
    const input = toVenueInput(values);
    const handlers = {
      onSuccess: () => {
        notify.success(venue ? 'The venue was updated.' : 'The venue was created.');
        onClose();
      },
      onError: (error: unknown) => {
        setFailure(describeLevel3Failure(error, 'venue'));
      },
    };
    if (venue) {
      update.mutate(
        { venueId: venue.id, values: { ...input, expectedUpdatedAt: venue.updatedAt } },
        handlers,
      );
    } else {
      create.mutate(input, handlers);
    }
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      preventClose={pending}
      title={venue ? `Edit ${venue.name}` : 'Add a venue'}
      description="Where students take the in-person exam."
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={pending} onClick={submit}>
            {venue ? 'Save venue' : 'Create venue'}
          </Button>
        </>
      }
    >
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      <div className={styles.column}>
        {text('name', 'Venue name', { required: true })}
        {text('address', 'Address', { required: true })}
        <div className={styles.row}>
          {text('city', 'City', { required: true })}
          {text('state', 'State', { required: true })}
          {text('pincode', 'PIN code', { required: true })}
        </div>
        <div className={styles.row}>
          <TextInput
            label="Total capacity"
            type="number"
            min={1}
            required
            value={values.capacity}
            error={errors.capacity}
            onChange={(event) => {
              set('capacity', event.target.value);
            }}
          />
          {venue && (
            <Select
              label="Status"
              options={[
                { value: 'ACTIVE', label: 'Active' },
                { value: 'INACTIVE', label: 'Inactive' },
              ]}
              value={values.status}
              onChange={(value) => {
                set('status', value === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
              }}
            />
          )}
        </div>
        <div className={styles.row}>
          {text('contactPerson', 'Contact person')}
          {text('contactNumber', 'Contact number')}
          {text('contactEmail', 'Contact email')}
        </div>
      </div>
    </Modal>
  );
}

import { useState } from 'react';
import { MapPin, Plus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDeleteVenue, useUpdateVenue, useVenues } from '@/hooks/use-level-3';
import { type Venue } from '@/types/level-3';

import { LEVEL_3_MANAGE } from '../access';
import { ACTIVE_TEXT, describeLevel3Failure, type Level3Failure } from '../level-3-model';
import { Feedback } from './Feedback';
import { SlotsDialog } from './SlotsDialog';
import { VenueDialog } from './VenueDialog';

import styles from '../Level3.module.css';

/** Venues with their capacity and slots. Deactivating keeps history; deleting needs no students. */
export function VenuesTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_MANAGE);
  const venues = useVenues(examId);
  const update = useUpdateVenue(examId);
  const remove = useDeleteVenue(examId);
  const [editing, setEditing] = useState<Venue | 'new' | null>(null);
  const [slotsOf, setSlotsOf] = useState<Venue | null>(null);
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toggle = (venue: Venue) => {
    setFailure(null);
    setNotice(null);
    update.mutate(
      {
        venueId: venue.id,
        values: {
          status: venue.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
          expectedUpdatedAt: venue.updatedAt,
        },
      },
      {
        onSuccess: () => {
          setNotice(
            venue.status === 'ACTIVE' ? 'The venue was deactivated.' : 'The venue is active.',
          );
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'venue'));
        },
      },
    );
  };

  const erase = (venue: Venue) => {
    setFailure(null);
    setNotice(null);
    remove.mutate(venue.id, {
      onSuccess: () => {
        setNotice(`${venue.name} was deleted.`);
      },
      onError: (error) => {
        setFailure(describeLevel3Failure(error, 'venue'));
      },
    });
  };

  const columns: DataTableColumn<Venue>[] = [
    {
      id: 'venue',
      header: 'Venue',
      hideable: false,
      cell: (venue) => (
        <span className={styles.stack}>
          <span className={styles.name}>{venue.name}</span>
          <span className={styles.muted}>
            {venue.address}, {venue.city}, {venue.state} {venue.pincode}
          </span>
        </span>
      ),
    },
    { id: 'capacity', header: 'Capacity', cell: (venue) => venue.capacity },
    { id: 'allocated', header: 'Allocated', cell: (venue) => venue.allocatedCount },
    { id: 'available', header: 'Available', cell: (venue) => venue.availableCapacity },
    { id: 'slots', header: 'Slots', cell: (venue) => venue.slotCount },
    {
      id: 'status',
      header: 'Status',
      cell: (venue) => (
        <Badge tone={ACTIVE_TEXT[venue.status].tone} dot>
          {ACTIVE_TEXT[venue.status].label}
        </Badge>
      ),
    },
  ];

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<Plus aria-hidden="true" />}
            onClick={() => {
              setEditing('new');
            }}
          >
            Add venue
          </Button>
        </div>
      )}
      <DataTable
        caption="Level 3 venues"
        hideCaption
        columns={columns}
        rows={[...(venues.data ?? [])]}
        getRowId={(venue) => venue.id}
        getRowLabel={(venue) => venue.name}
        loading={venues.isPending}
        error={venues.isError ? describeLevel3Failure(venues.error, 'load').message : false}
        onRetry={() => void venues.refetch()}
        showColumnToggle={false}
        rowActions={(venue) => [
          {
            id: 'slots',
            label: manage ? 'Manage slots' : 'View slots',
            onSelect: () => {
              setSlotsOf(venue);
            },
          },
          ...(manage
            ? [
                {
                  id: 'edit',
                  label: 'Edit venue',
                  onSelect: () => {
                    setEditing(venue);
                  },
                },
                {
                  id: 'toggle',
                  label: venue.status === 'ACTIVE' ? 'Deactivate venue' : 'Activate venue',
                  onSelect: () => {
                    toggle(venue);
                  },
                },
                {
                  id: 'delete',
                  label: 'Delete venue',
                  onSelect: () => {
                    erase(venue);
                  },
                },
              ]
            : []),
        ]}
        emptyState={
          <EmptyState
            icon={MapPin}
            title="No venues yet"
            description="Add the venues where students take the in-person exam, then add their slots."
          />
        }
      />
      {editing !== null && (
        <VenueDialog
          examId={examId}
          venue={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {slotsOf && (
        <SlotsDialog
          examId={examId}
          venue={slotsOf}
          manage={manage}
          onClose={() => {
            setSlotsOf(null);
          }}
        />
      )}
    </div>
  );
}

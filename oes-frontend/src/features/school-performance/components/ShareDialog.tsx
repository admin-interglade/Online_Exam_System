import { useState } from 'react';
import { Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Textarea } from '@/components/inputs/Textarea';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Modal } from '@/components/modals/Modal';
import { useNotify } from '@/hooks/use-notify';
import { useCreateShare, useShareRecipients } from '@/hooks/use-school-performance-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type PerformanceFilters, type SchoolRef } from '@/types/school-performance';

import { writeFilters } from '../performance-model';

import styles from '../SchoolPerformance.module.css';

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  school: SchoolRef;
  filters: PerformanceFilters;
}

const MESSAGE_MAX = 500;

/**
 * Shares this school's report (as it is now, with the current filters) with the school's active
 * School Admins. Each gets an email with a link only — no figures leave the system by email.
 * One request id per opened dialog: pressing Share twice (or a retry after a timeout) returns
 * the first share instead of notifying twice.
 */
export function ShareDialog({ open, onClose, school, filters }: ShareDialogProps) {
  const recipients = useShareRecipients(school.id, open);
  const share = useCreateShare();
  const notify = useNotify();
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setRequestId(crypto.randomUUID());
      setMessage('');
      share.reset();
    }
  }

  const list = recipients.data?.recipients ?? [];
  const error = share.isError ? normalizeApiError(share.error) : null;
  const noRecipients = recipients.isSuccess && list.length === 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      preventClose={share.isPending}
      title={`Share with ${school.name}`}
      description="The school’s admins get an email with a link to this report. The report is frozen as it is now."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={share.isPending}>
            Cancel
          </Button>
          <Button
            leadingIcon={<Send aria-hidden="true" />}
            loading={share.isPending}
            disabled={share.isPending || !recipients.isSuccess || noRecipients || !school.isActive}
            onClick={() => {
              const trimmed = message.trim();
              share.mutate(
                {
                  schoolId: school.id,
                  requestId,
                  filters: Object.fromEntries(writeFilters(filters).entries()),
                  ...(trimmed ? { message: trimmed } : {}),
                },
                {
                  onSuccess: (result) => {
                    const sent = result.share.recipients.filter(
                      (item) => item.deliveryStatus === 'SENT',
                    ).length;
                    notify.success(
                      `Report shared with ${String(sent)} of ${String(result.share.recipients.length)} admins.`,
                    );
                    onClose();
                  },
                },
              );
            }}
          >
            Share report
          </Button>
        </>
      }
    >
      <div className={styles.stackLarge}>
        {!school.isActive && (
          <Alert status="warning">This school is inactive; its report cannot be shared.</Alert>
        )}
        {recipients.isPending && <Skeleton height="var(--space-12)" />}
        {recipients.isError && (
          <Alert status="error">The school’s admins could not be loaded.</Alert>
        )}
        {noRecipients && (
          <Alert status="warning">This school has no active School Admin to share with.</Alert>
        )}
        {list.length > 0 && (
          <div className={styles.stack}>
            <p className={styles.name}>Recipients</p>
            <ul className={styles.recipientList}>
              {list.map((item) => (
                <li key={item.id}>
                  {item.name ? `${item.name} · ` : ''}
                  {item.email}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Textarea
          label="Message (optional)"
          maxLength={MESSAGE_MAX}
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
          }}
        />
        {error && (
          <Alert status="error">
            {error.kind === 'conflict'
              ? 'The report could not be shared: the school is inactive or has no active School Admin.'
              : 'The report could not be shared. Try again in a moment.'}
          </Alert>
        )}
      </div>
    </Modal>
  );
}

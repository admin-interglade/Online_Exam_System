import { useState } from 'react';
import { FilePen } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useNotify } from '@/hooks/use-notify';
import { useProfileChangeRequests } from '@/hooks/use-student-profile';
import { type ProfileChangeRequest } from '@/types/student-profile';
import { formatDisplayDate } from '@/utils/date';

import { describeChange, REQUEST_STATUS_TEXT } from '../change-request-model';
import { ChangeRequestDialog } from './ChangeRequestDialog';

import styles from '../StudentProfile.module.css';

function RequestItem({ request }: { request: ProfileChangeRequest }) {
  const status = REQUEST_STATUS_TEXT[request.status];
  return (
    <li className={styles.request}>
      <div className={styles.requestHeader}>
        <Badge tone={status.tone}>{status.label}</Badge>
        <span className={styles.note}>
          Submitted {formatDisplayDate(request.createdAt.slice(0, 10))}
          {request.decidedAt && ` · Decided ${formatDisplayDate(request.decidedAt.slice(0, 10))}`}
        </span>
      </div>
      <ul className={styles.requestChanges}>
        {request.changes.map((change) => {
          const text = describeChange(change);
          return (
            <li key={change.field}>
              <strong>{text.label}:</strong> {text.from} → {text.to}
            </li>
          );
        })}
      </ul>
      {request.studentNote && <p className={styles.note}>Your note: {request.studentNote}</p>}
      {request.decisionReason && <p>Administrator’s reason: {request.decisionReason}</p>}
    </li>
  );
}

/**
 * The student's own correction requests (date of birth, grade, school) and the form to send one.
 * Only one request can wait for review at a time, so the button is off while one is pending.
 */
export function ChangeRequestsSection() {
  const notify = useNotify();
  const requests = useProfileChangeRequests();
  const [open, setOpen] = useState(false);
  const pending = requests.data?.some((request) => request.status === 'PENDING') ?? false;

  return (
    <Card
      as="section"
      aria-label="Profile corrections"
      title="Profile corrections"
      description="Ask an administrator to correct your date of birth, grade or school."
      actions={
        <Button
          variant="secondary"
          disabled={!requests.data || pending}
          onClick={() => {
            setOpen(true);
          }}
        >
          Request a correction
        </Button>
      }
    >
      {pending && (
        <p className={styles.note}>
          A request is waiting for review. You can send another one after it has been decided.
        </p>
      )}
      {requests.isPending ? (
        <Skeleton height="var(--size-dashboard-card-min)" />
      ) : requests.isError ? (
        <ErrorState
          title="We couldn't load your correction requests"
          message={requests.error.userMessage}
          onRetry={() => void requests.refetch()}
          retrying={requests.isFetching}
        />
      ) : requests.data.length === 0 ? (
        <EmptyState
          icon={FilePen}
          title="No correction requests"
          description="If a locked detail is wrong, request a correction."
        />
      ) : (
        <ul className={styles.requests} aria-label="Your correction requests">
          {requests.data.map((request) => (
            <RequestItem key={request.id} request={request} />
          ))}
        </ul>
      )}
      {open && (
        <ChangeRequestDialog
          onClose={() => {
            setOpen(false);
          }}
          onSubmitted={() => {
            setOpen(false);
            notify.success('Your correction request was sent for review.');
          }}
        />
      )}
    </Card>
  );
}

import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Check, Inbox, X } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useNotify } from '@/hooks/use-notify';
import { useChangeRequests, useDecideChangeRequest } from '@/hooks/use-student-admin-queries';
import { type ChangeRequest, type ChangeRequestStatus } from '@/types/students';

import { ReasonDialog } from '../components/ReasonDialog';
import { actionFailure } from '../errors';
import { FIELD_LABELS, formatDate, formatDateTime } from '../labels';
import { STUDENT_PATHS } from '../paths';

import styles from '../Students.module.css';

const STATUS_OPTIONS: { value: ChangeRequestStatus; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
];
const TONES = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'error',
  CANCELLED: 'neutral',
} as const;
const PAGE_SIZE = 20;

function show(change: ChangeRequest['changes'][number], which: 'current' | 'requested') {
  const value = change[which];
  const label = which === 'current' ? change.currentLabel : change.requestedLabel;
  if (value === null) return 'Not set';
  if (change.field === 'schoolId') return label ?? 'Unknown school';
  if (change.field === 'dateOfBirth') return formatDate(String(value));
  return String(value);
}

/** Profile change requests from students: review, approve or reject with a reason. */
export function ChangeRequestsPage() {
  const [params, setParams] = useSearchParams();
  const status =
    STATUS_OPTIONS.find((option) => option.value === params.get('status'))?.value ?? 'PENDING';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const requests = useChangeRequests(status, page, PAGE_SIZE);
  const decide = useDecideChangeRequest();
  const notify = useNotify();
  const [deciding, setDeciding] = useState<{
    request: ChangeRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);

  const setQuery = (next: { status?: ChangeRequestStatus; page?: number }) => {
    const search = new URLSearchParams();
    const nextStatus = next.status ?? status;
    if (nextStatus !== 'PENDING') search.set('status', nextStatus);
    const nextPage = next.page ?? 1;
    if (nextPage > 1) search.set('page', String(nextPage));
    setParams(search, { replace: true });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Profile change requests"
        description="Corrections students asked for. Approving applies the change and recalculates the category."
        breadcrumbs={<Link to={STUDENT_PATHS.list}>Back to students</Link>}
      />
      <Card>
        <Select
          label="Show"
          options={STATUS_OPTIONS}
          value={status}
          onChange={(value) => {
            setQuery({ status: (value ?? 'PENDING') as ChangeRequestStatus });
          }}
        />
      </Card>

      {requests.isPending ? (
        <Skeleton height="var(--size-modal-sm)" />
      ) : requests.isError ? (
        <ErrorState
          title="The requests could not be loaded"
          onRetry={() => void requests.refetch()}
          retrying={requests.isFetching}
        />
      ) : requests.data.items.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={status === 'PENDING' ? 'No requests waiting' : 'No requests here'}
          description={status === 'PENDING' ? 'New requests from students appear here.' : undefined}
        />
      ) : (
        <>
          <p className={styles.muted} role="status">
            {requests.data.page.totalItems.toLocaleString('en-IN')}{' '}
            {requests.data.page.totalItems === 1 ? 'request' : 'requests'}
          </p>
          {requests.data.items.map((request) => (
            <Card
              key={request.id}
              as="article"
              aria-label={`Request from ${request.student.name}`}
              title={
                <span className={styles.inline}>
                  <Link to={STUDENT_PATHS.detail(request.student.id)}>{request.student.name}</Link>
                  <Badge tone={TONES[request.status]}>
                    {STATUS_OPTIONS.find((option) => option.value === request.status)?.label}
                  </Badge>
                </span>
              }
              description={`${request.student.email} · ${request.student.schoolName ?? 'No listed school'} · submitted ${formatDateTime(request.createdAt)} · request ${request.id.slice(0, 8).toUpperCase()}`}
              actions={
                request.status === 'PENDING' ? (
                  <div className={styles.inline}>
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<X aria-hidden="true" />}
                      onClick={() => {
                        setDeciding({ request, decision: 'REJECTED' });
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      leadingIcon={<Check aria-hidden="true" />}
                      onClick={() => {
                        setDeciding({ request, decision: 'APPROVED' });
                      }}
                    >
                      Approve
                    </Button>
                  </div>
                ) : undefined
              }
            >
              <div className={styles.scroll}>
                <table className={styles.table}>
                  <caption className="srOnly">Requested changes</caption>
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">On the profile</th>
                      <th scope="col">Requested</th>
                    </tr>
                  </thead>
                  <tbody>
                    {request.changes.map((change) => (
                      <tr key={change.field}>
                        <td>{FIELD_LABELS[change.field]}</td>
                        <td>{show(change, 'current')}</td>
                        <td>{show(change, 'requested')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {request.studentNote && <p>Student&apos;s note: {request.studentNote}</p>}
              {request.decidedAt && (
                <p className={styles.muted}>
                  Decided {formatDateTime(request.decidedAt)}
                  {request.decidedBy ? ` by ${request.decidedBy}` : ''}
                  {request.decisionReason ? `: ${request.decisionReason}` : ''}
                </p>
              )}
            </Card>
          ))}
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            totalItems={requests.data.page.totalItems}
            onPageChange={(next) => {
              setQuery({ page: next });
            }}
          />
        </>
      )}

      <ReasonDialog
        open={deciding !== null}
        tone={deciding?.decision === 'REJECTED' ? 'danger' : 'default'}
        title={
          deciding?.decision === 'APPROVED'
            ? `Approve ${deciding.request.student.name}'s request?`
            : `Reject ${deciding?.request.student.name ?? ''}'s request?`
        }
        description={
          deciding?.decision === 'APPROVED'
            ? 'The requested values are saved to the profile and the category is recalculated if needed.'
            : 'The profile stays as it is. The student can see the decision and your reason.'
        }
        confirmLabel={deciding?.decision === 'APPROVED' ? 'Approve and apply' : 'Reject request'}
        onCancel={() => {
          setDeciding(null);
        }}
        failureMessage={actionFailure}
        onConfirm={async (reason) => {
          if (!deciding) return;
          const result = await decide.mutateAsync({
            requestId: deciding.request.id,
            decision: deciding.decision,
            reason,
          });
          notify.success(
            result.update
              ? `Applied. ${result.update.categoryRecalculated ? `Category: ${result.update.categoryAfter.name ?? 'awaiting review'}.` : ''}`
              : 'Request rejected.',
            { title: deciding.decision === 'APPROVED' ? 'Request approved' : 'Request rejected' },
          );
          setDeciding(null);
        }}
      />
    </div>
  );
}

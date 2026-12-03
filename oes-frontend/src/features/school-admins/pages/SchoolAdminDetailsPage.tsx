import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSchoolAdmin, useSchoolAdminHistory } from '@/hooks/use-school-admin-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { availableCommands } from '../account-actions';
import { ACCESS_TEXT, describeEntry, formatDateTime } from '../account-labels';
import { AccountActionDialog, type PendingAction } from '../components/AccountActionDialog';
import { AccountStatusBadge } from '../components/AccountStatusBadge';
import { listPathFrom, SCHOOL_ADMIN_PATHS } from '../paths';

import styles from '../SchoolAdmins.module.css';

const INVITATION_TEXT = {
  PENDING: 'Not sent yet',
  SENT: 'Sent, not accepted yet',
  FAILED: 'The last email failed',
  EXPIRED: 'Expired',
  ACCEPTED: 'Accepted',
} as const;

/** One School Admin: details, what they can do now, actions, and administrative history. */
export function SchoolAdminDetailsPage() {
  const { accountId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const account = useSchoolAdmin(accountId);
  const history = useSchoolAdminHistory(accountId);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const backTo = listPathFrom(returnState);

  if (account.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (account.isError) {
    const kind = normalizeApiError(account.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="School Admin" />
        <ErrorState
          title={kind === 'notFound' ? 'School Admin not found' : 'The account could not be loaded'}
          message={
            kind === 'forbidden' ? 'You do not have permission to view this account.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void account.refetch()
          }
          retrying={account.isFetching}
        />
        <Link to={backTo}>Back to School Admins</Link>
      </div>
    );
  }

  const data = account.data;
  const commands = availableCommands(data);
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.name ?? data.email} <AccountStatusBadge status={data.status} />
          </span>
        }
        description={`School Admin${data.school ? ` of ${data.school.name} (${data.school.code})` : ''}`}
        breadcrumbs={<Link to={backTo}>Back to School Admins</Link>}
        actions={
          <>
            {data.allowedActions.includes('EDIT') && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(SCHOOL_ADMIN_PATHS.edit(data.id), { state: returnState })
                }
              >
                Edit
              </Button>
            )}
            {commands.map((item) => (
              <Button
                key={item.command}
                variant={item.danger ? 'danger' : 'secondary'}
                onClick={() => {
                  setPending({ account: data, command: item.command });
                }}
              >
                {item.label}
              </Button>
            ))}
          </>
        }
      />

      {data.access !== 'CAN_SIGN_IN' && (
        <Alert status={data.access === 'INVITATION_PENDING' ? 'info' : 'warning'}>
          {ACCESS_TEXT[data.access]}
        </Alert>
      )}

      <Card as="section" aria-label="Account details" title="Account">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Email address</dt>
            <dd>{data.email}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Contact number</dt>
            <dd>{data.mobile}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Username</dt>
            <dd>{data.username ?? 'Not set'}</dd>
          </div>
          <div className={styles.fact}>
            <dt>School</dt>
            <dd>
              {data.school
                ? `${data.school.name} (${data.school.code})${data.school.status === 'DEACTIVATED' ? ', deactivated' : ''}`
                : 'Not set'}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Invitation</dt>
            <dd>
              {data.invitation
                ? `${INVITATION_TEXT[data.invitation.status]}${data.invitation.status === 'SENT' ? ` (expires ${formatDateTime(data.invitation.expiresAt)})` : ''}`
                : 'Set up without an invitation'}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt>Last sign-in</dt>
            <dd>{formatDateTime(data.lastLoginAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Created</dt>
            <dd>{formatDateTime(data.createdAt)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Last updated</dt>
            <dd>{formatDateTime(data.updatedAt)}</dd>
          </div>
        </dl>
      </Card>

      <Card as="section" aria-label="History" title="History">
        {history.isPending ? (
          <Skeleton height="var(--size-control-lg)" />
        ) : history.isError ? (
          <ErrorState
            title="The history could not be loaded"
            onRetry={() => void history.refetch()}
            retrying={history.isFetching}
          />
        ) : !history.data.available ? (
          <p className={styles.muted}>
            This environment keeps the audit trail in its logs only, so the history cannot be shown
            here.
          </p>
        ) : history.data.entries.length === 0 ? (
          <EmptyState title="No recorded changes yet" />
        ) : (
          <ol className={styles.history}>
            {history.data.entries.map((entry) => {
              const { title, detail } = describeEntry(entry);
              return (
                <li key={entry.id} className={styles.historyItem}>
                  <span className={styles.name}>{title}</span>
                  <span className={styles.muted}>
                    {formatDateTime(entry.occurredAt)} ·{' '}
                    {entry.actor.name ??
                      (entry.actor.type === 'user' ? 'A user' : entry.actor.type)}
                  </span>
                  {detail && <span className={styles.muted}>{detail}</span>}
                </li>
              );
            })}
          </ol>
        )}
      </Card>

      <AccountActionDialog
        pending={pending}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}

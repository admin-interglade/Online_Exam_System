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
import { useAdminUser, useAdminUserHistory } from '@/hooks/use-admin-user-queries';
import { normalizeApiError } from '@/services/api/api-error';

import { availableCommands } from '../account-actions';
import {
  describeEntry,
  formatDateTime,
  LAST_ADMIN_TEXT,
  ROLE_DESCRIPTION,
  ROLE_LABEL,
  STATUS_TEXT,
  who,
} from '../account-labels';
import { AdminActionDialog, type PendingAction } from '../components/AdminActionDialog';
import { AdminStatusBadge } from '../components/AdminStatusBadge';
import { ADMIN_USER_PATHS, listPathFrom } from '../paths';

import styles from '../AdminUsers.module.css';

const INVITATION_TEXT = {
  PENDING: 'Not sent yet',
  SENT: 'Sent, not accepted yet',
  FAILED: 'The last email failed',
  EXPIRED: 'Expired',
  ACCEPTED: 'Accepted',
} as const;

/** One administrator: details, what they can do now, actions, and administrative history. */
export function AdminUserDetailsPage() {
  const { accountId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const account = useAdminUser(accountId);
  const history = useAdminUserHistory(accountId);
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
        <PageHeader title="Admin user" />
        <ErrorState
          title={kind === 'notFound' ? 'Admin user not found' : 'The account could not be loaded'}
          message={
            kind === 'forbidden' ? 'You do not have permission to view this account.' : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void account.refetch()
          }
          retrying={account.isFetching}
        />
        <Link to={backTo}>Back to admin users</Link>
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
            {who(data)} <AdminStatusBadge status={data.status} />
          </span>
        }
        description={`${ROLE_LABEL[data.role]}${data.isSelf ? ' · your account' : ''}`}
        breadcrumbs={<Link to={backTo}>Back to admin users</Link>}
        actions={
          <>
            {data.allowedActions.includes('EDIT') && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(ADMIN_USER_PATHS.edit(data.id), { state: returnState })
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

      {data.status !== 'ACTIVE' && (
        <Alert status={data.status === 'INVITATION_PENDING' ? 'info' : 'warning'}>
          {STATUS_TEXT[data.status]}
        </Alert>
      )}
      {data.lastActiveOrganizationAdmin && <Alert status="info">{LAST_ADMIN_TEXT}</Alert>}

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
            <dt>Role</dt>
            <dd>
              {ROLE_LABEL[data.role]}
              <span className={styles.muted}> — {ROLE_DESCRIPTION[data.role]}</span>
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

      <AdminActionDialog
        pending={pending}
        onClose={() => {
          setPending(null);
        }}
      />
    </div>
  );
}

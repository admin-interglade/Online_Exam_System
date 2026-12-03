import { useState } from 'react';
import { RefreshCw, UserPlus } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useForm } from '@/hooks/use-form';
import { useNotify } from '@/hooks/use-notify';
import {
  useCreateSchoolAdmin,
  useResendInvitation,
  useSchoolAdmins,
} from '@/hooks/use-school-queries';
import { type School, type SchoolAdmin } from '@/types/schools';

import {
  adminServerErrors,
  adminValidation,
  type AdminValues,
  EMPTY_ADMIN,
  saveFailureMessage,
  toAdminRequest,
} from '../school-form-model';
import { InvitationStatusBadge } from './InvitationStatusBadge';
import { SchoolAdminFields } from './SchoolAdminFields';

import styles from '../Schools.module.css';

const VALIDATION = adminValidation();

function when(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-IN');
}

function invitationText(admin: SchoolAdmin): string {
  const invitation = admin.invitation;
  if (!invitation) return 'Provisioned without an invitation.';
  switch (invitation.status) {
    case 'ACCEPTED':
      return `Accepted ${when(invitation.acceptedAt)}.`;
    case 'SENT':
      return `Sent ${when(invitation.lastSentAt)}; the link expires ${when(invitation.expiresAt)}.`;
    case 'EXPIRED':
      return `The link expired ${when(invitation.expiresAt)}. Send a new one.`;
    case 'FAILED':
      return `The last email failed ${when(invitation.lastFailureAt)}. The account is kept; send it again.`;
    default:
      return 'Not sent yet.';
  }
}

/** The school's School Admins, their invitation status, re-sending, and adding one. */
export function SchoolAdminsCard({ school }: { school: Pick<School, 'id' | 'name' | 'status'> }) {
  const notify = useNotify();
  const admins = useSchoolAdmins(school.id);
  const resend = useResendInvitation();
  const createAdmin = useCreateSchoolAdmin();
  const [adding, setAdding] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [created, setCreated] = useState<SchoolAdmin | null>(null);
  const active = school.status === 'ACTIVE';

  const form = useForm<AdminValues>({
    initialValues: EMPTY_ADMIN,
    validate: VALIDATION,
    onSubmit: async (values) => {
      setCreated(null);
      try {
        const result = await createAdmin.mutateAsync({
          schoolId: school.id,
          request: toAdminRequest(values),
        });
        setCreated(result.admin);
        form.reset(EMPTY_ADMIN);
        setAdding(false);
      } catch (error: unknown) {
        for (const [field, message] of Object.entries(adminServerErrors(error))) {
          form.setFieldError(field as keyof AdminValues, message);
        }
        throw error;
      }
    },
  });

  const sendAgain = async (admin: SchoolAdmin) => {
    // One request per admin at a time; the backend also enforces a cooldown.
    if (resendingId !== null) return;
    setResendingId(admin.id);
    try {
      const updated = await resend.mutateAsync({ schoolId: school.id, userId: admin.id });
      if (updated.invitation?.status === 'FAILED') {
        notify.error('The invitation email could not be sent. Try again later.', {
          title: 'Invitation failed',
        });
      } else {
        notify.success(`A new invitation was sent to ${admin.email}.`, {
          title: 'Invitation sent',
        });
      }
    } catch (error: unknown) {
      notify.error(saveFailureMessage(error, 'invitation'), { title: 'Invitation not sent' });
    } finally {
      setResendingId(null);
    }
  };

  const createFailure =
    form.submitError === null ? null : saveFailureMessage(form.submitError, 'School Admin');

  return (
    <Card
      as="section"
      aria-label="School Admins"
      title="School Admins"
      description="School Admins manage this school's students and see its results."
      actions={
        active && !adding ? (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<UserPlus aria-hidden="true" />}
            onClick={() => {
              setAdding(true);
            }}
          >
            Add School Admin
          </Button>
        ) : undefined
      }
    >
      <div className={styles.form}>
        {!active && (
          <Alert status="info">
            This school is deactivated, so its School Admins cannot sign in and no invitations can
            be sent.
          </Alert>
        )}
        {created && (
          <Alert
            status={created.invitation?.status === 'FAILED' ? 'warning' : 'success'}
            title={
              created.invitation?.status === 'FAILED'
                ? 'Account created; the invitation failed'
                : 'School Admin added'
            }
            onDismiss={() => {
              setCreated(null);
            }}
          >
            {created.invitation?.status === 'FAILED'
              ? `The account for ${created.email} exists, but the email could not be sent. Use "Send invitation again" below.`
              : `An invitation was emailed to ${created.email}.`}
          </Alert>
        )}

        {admins.isPending ? (
          <Skeleton height="var(--size-control-lg)" />
        ) : admins.isError ? (
          <ErrorState
            title="School Admins could not be loaded"
            onRetry={() => void admins.refetch()}
            retrying={admins.isFetching}
          />
        ) : admins.data.length === 0 ? (
          <EmptyState
            icon={UserPlus}
            title="No School Admin yet"
            description={active ? 'Add one to give the school access.' : undefined}
          />
        ) : (
          <ul className={styles.adminList}>
            {admins.data.map((admin) => (
              <li key={admin.id} className={styles.adminItem}>
                <div className={styles.stepBody}>
                  <span className={styles.stepTitle}>{admin.name ?? admin.email}</span>
                  <span className={styles.muted}>
                    {admin.email} · {admin.mobile}
                    {admin.username ? ` · ${admin.username}` : ''}
                  </span>
                  <span className={styles.muted}>{invitationText(admin)}</span>
                </div>
                <div className={styles.inline}>
                  {admin.invitation && <InvitationStatusBadge status={admin.invitation.status} />}
                  {active && admin.invitation && admin.invitation.status !== 'ACCEPTED' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<RefreshCw aria-hidden="true" />}
                      loading={resendingId === admin.id}
                      disabled={!admin.invitation.canResend || resendingId !== null}
                      title={
                        admin.invitation.canResend
                          ? undefined
                          : 'Sent a moment ago. You can send it again shortly.'
                      }
                      onClick={() => void sendAgain(admin)}
                    >
                      Send invitation again
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {adding && active && (
          <form
            noValidate
            aria-label="Add a School Admin"
            className={styles.form}
            onSubmit={(event) => void form.handleSubmit(event)}
          >
            <SchoolAdminFields getInputProps={form.getInputProps} schoolName={school.name} />
            {createFailure && (
              <Alert status="error" title="School Admin not added">
                {createFailure}
              </Alert>
            )}
            <div className={styles.actions}>
              <Button
                variant="tertiary"
                disabled={form.isSubmitting}
                onClick={() => {
                  form.reset(EMPTY_ADMIN);
                  setAdding(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={form.isSubmitting}
                leadingIcon={<UserPlus aria-hidden="true" />}
              >
                Add and send invitation
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

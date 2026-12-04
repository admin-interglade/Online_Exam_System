import { type ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Pencil, Send } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useNotify } from '@/hooks/use-notify';
import { useResendActivation, useSchoolStudent } from '@/hooks/use-school-students-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SchoolStudentDetail } from '@/types/school-students';

import { StatusChangeDialog, type StatusTarget } from '../components/StatusChangeDialog';
import { ActivationBadge, ConsentBadge, StudentStatusBadge } from '../components/StudentBadges';
import {
  actionFailure,
  categoryLabel,
  DELIVERY_LABELS,
  formatDate,
  formatDateTime,
  RELATIONSHIP_LABELS,
} from '../labels';
import { listPathFrom, SCHOOL_STUDENT_PATHS } from '../paths';

import styles from '../SchoolStudents.module.css';

const GENDER_LABELS: Readonly<Record<SchoolStudentDetail['gender'], string>> = {
  MALE: 'Male',
  FEMALE: 'Female',
  OTHER: 'Other',
  PREFER_NOT_TO_SAY: 'Prefer not to say',
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** One student of the school: profile, activation and guardian consent, with the allowed actions. */
export function SchoolStudentDetailsPage() {
  const { studentId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const student = useSchoolStudent(studentId);
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);
  const backTo = listPathFrom(returnState);

  if (student.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (student.isError) {
    const kind = normalizeApiError(student.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Student" />
        <ErrorState
          title={kind === 'notFound' ? 'Student not found' : 'The student could not be loaded'}
          message={
            kind === 'notFound'
              ? 'This student is not registered at your school.'
              : kind === 'forbidden'
                ? 'You do not have permission to view this student.'
                : undefined
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void student.refetch()
          }
          retrying={student.isFetching}
        />
        <Link to={backTo}>Back to students</Link>
      </div>
    );
  }

  const data = student.data;
  const can = (action: SchoolStudentDetail['allowedActions'][number]) =>
    data.allowedActions.includes(action);

  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.name} <StudentStatusBadge status={data.status} />
          </span>
        }
        description={`${data.school.name} · Grade ${String(data.grade)}`}
        breadcrumbs={<Link to={backTo}>Back to students</Link>}
        actions={
          <>
            {can('EDIT') && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() =>
                  void navigate(SCHOOL_STUDENT_PATHS.edit(data.id), { state: returnState })
                }
              >
                Edit details
              </Button>
            )}
            {can('DEACTIVATE') && (
              <Button
                variant="danger"
                onClick={() => {
                  setStatusTarget({ student: data, action: 'deactivate' });
                }}
              >
                Deactivate
              </Button>
            )}
            {can('REACTIVATE') && (
              <Button
                onClick={() => {
                  setStatusTarget({ student: data, action: 'reactivate' });
                }}
              >
                Reactivate
              </Button>
            )}
          </>
        }
      />

      {data.deactivation && (
        <Alert status="warning" title="Deactivated">
          {formatDateTime(data.deactivation.at)}
          {data.deactivation.by ? ` by ${data.deactivation.by}` : ''}
          {data.deactivation.reason ? `. Reason: ${data.deactivation.reason}` : ''}
        </Alert>
      )}

      <div className={styles.sections}>
        <Card as="section" aria-label="Profile" title="Profile" className={styles.full}>
          <dl className={styles.facts}>
            <Fact label="Full name">{data.name}</Fact>
            <Fact label="Date of birth">
              {formatDate(data.dateOfBirth)} (age {data.ageAtRegistration} at registration)
            </Fact>
            <Fact label="Gender">{GENDER_LABELS[data.gender]}</Fact>
            <Fact label="Grade">{data.grade}</Fact>
            <Fact label="Category">{categoryLabel(data.category)}</Fact>
            <Fact label="School">
              {data.school.code ? `${data.school.name} (${data.school.code})` : data.school.name}
            </Fact>
            <Fact label="Email address">
              {data.email} {data.emailVerified ? '(verified)' : '(not verified)'}
            </Fact>
            <Fact label="Mobile number">
              {data.mobile} {data.mobileVerified ? '(verified)' : '(not verified)'}
            </Fact>
            <Fact label="Parent / guardian">{data.parentGuardianName}</Fact>
            <Fact label="Guardian email">{data.guardianEmail ?? '—'}</Fact>
            <Fact label="Guardian mobile">{data.guardianMobile ?? '—'}</Fact>
            <Fact label="Address">{data.address}</Fact>
            <Fact label="Registered">
              {formatDateTime(data.registeredAt)}
              {data.registeredBySchool ? ' by the school' : ' (self-registered)'}
            </Fact>
            <Fact label="Last updated">{formatDateTime(data.updatedAt)}</Fact>
          </dl>
        </Card>
        <ActivationSection student={data} canResend={can('RESEND_ACTIVATION')} />
        <Card as="section" aria-label="Guardian consent" title="Guardian consent">
          <dl className={styles.facts}>
            <Fact label="Status">
              <ConsentBadge status={data.consentDetails.status} />
            </Fact>
            <Fact label="Given">{formatDateTime(data.consentDetails.givenAt)}</Fact>
            <Fact label="Given by">
              {data.consentDetails.guardianName
                ? `${data.consentDetails.guardianName}${data.consentDetails.guardianRelationship ? ` (${RELATIONSHIP_LABELS[data.consentDetails.guardianRelationship]})` : ''}`
                : '—'}
            </Fact>
          </dl>
          {data.consentDetails.status === 'PENDING' && (
            <p className={styles.muted}>
              A parent or guardian gives consent when the student first signs in.
            </p>
          )}
          {data.consentDetails.status === null && (
            <p className={styles.muted}>This student registered themselves; no consent record.</p>
          )}
        </Card>
      </div>

      <StatusChangeDialog
        target={statusTarget}
        onClose={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}

function ActivationSection({
  student,
  canResend,
}: {
  student: SchoolStudentDetail;
  canResend: boolean;
}) {
  const resend = useResendActivation();
  const notify = useNotify();
  const [failure, setFailure] = useState<string | null>(null);
  const details = student.activationDetails;
  const cooling =
    details.resendAvailableAt !== null && new Date(details.resendAvailableAt) > new Date();

  const send = () => {
    setFailure(null);
    resend.mutate(student.id, {
      onSuccess: () => {
        notify.success(`A new activation link was sent to ${student.name}.`);
      },
      onError: (error) => {
        setFailure(actionFailure(error));
      },
    });
  };

  return (
    <Card
      as="section"
      aria-label="Activation"
      title="Activation"
      actions={
        canResend ? (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Send aria-hidden="true" />}
            loading={resend.isPending}
            disabled={!details.canResend || cooling}
            onClick={send}
          >
            Resend link
          </Button>
        ) : undefined
      }
    >
      <dl className={styles.facts}>
        <Fact label="Status">
          <ActivationBadge status={details.status} />
        </Fact>
        <Fact label="Link expires">{formatDateTime(details.expiresAt)}</Fact>
        <Fact label="Last sent">{formatDateTime(details.lastSentAt)}</Fact>
        <Fact label="Times sent">{details.sendCount}</Fact>
        <Fact label="Email">{details.email ? DELIVERY_LABELS[details.email] : '—'}</Fact>
        <Fact label="SMS">{details.sms ? DELIVERY_LABELS[details.sms] : '—'}</Fact>
      </dl>
      {cooling && details.resendAvailableAt && (
        <p className={styles.muted}>
          You can send another link after {formatDateTime(details.resendAvailableAt)}.
        </p>
      )}
      {failure && (
        <Alert status="error" title="The link was not sent">
          {failure}
        </Alert>
      )}
    </Card>
  );
}

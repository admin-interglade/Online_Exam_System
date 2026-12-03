import { type ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { GitMerge, Pencil } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useStudent, useStudentSection } from '@/hooks/use-student-admin-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type StudentDetail } from '@/types/students';

import { StudentStatusBadge } from '../components/StudentStatusBadge';
import { type StatusTarget, StudentStatusDialog } from '../components/StudentStatusDialog';
import { FIELD_LABELS, formatDate, formatDateTime, formatMoney } from '../labels';
import { listPathFrom, STUDENT_PATHS } from '../paths';

import styles from '../Students.module.css';

/** One student: profile and every related record, each section loading on its own. */
export function StudentDetailsPage() {
  const { studentId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const returnState: unknown = location.state;
  const student = useStudent(studentId);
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
            kind === 'forbidden' ? 'You do not have permission to view this student.' : undefined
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
  const can = (action: StudentDetail['allowedActions'][number]) =>
    data.allowedActions.includes(action);
  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.name} <StudentStatusBadge status={data.status} />
          </span>
        }
        description={`Student ID ${data.id}`}
        breadcrumbs={<Link to={backTo}>Back to students</Link>}
        actions={
          <>
            {can('EDIT') && (
              <Button
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() => void navigate(STUDENT_PATHS.edit(data.id), { state: returnState })}
              >
                Edit profile
              </Button>
            )}
            {can('MERGE') && (
              <Button
                variant="secondary"
                leadingIcon={<GitMerge aria-hidden="true" />}
                onClick={() => void navigate(STUDENT_PATHS.mergeFrom(data.id))}
              >
                Merge duplicate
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

      {data.mergedInto && (
        <Alert status="info" title="Merged account">
          Merged into{' '}
          <Link to={STUDENT_PATHS.detail(data.mergedInto.id)}>{data.mergedInto.name}</Link> on{' '}
          {formatDateTime(data.mergedInto.mergedAt)}. Its records now belong to that account.
        </Alert>
      )}
      {data.deactivation && !data.mergedInto && (
        <Alert status="warning" title="Deactivated">
          {formatDateTime(data.deactivation.at)}
          {data.deactivation.by ? ` by ${data.deactivation.by}` : ''}
          {data.deactivation.reason ? `. Reason: ${data.deactivation.reason}` : ''}
        </Alert>
      )}
      {data.pendingChangeRequestId && (
        <Alert status="info" title="Change request waiting">
          This student asked for a profile correction.{' '}
          <Link to={STUDENT_PATHS.changeRequests}>Review change requests</Link>
        </Alert>
      )}

      <Tabs
        aria-label="Student sections"
        defaultValue="profile"
        items={[
          { value: 'profile', label: 'Profile', content: <ProfileSection student={data} /> },
          { value: 'payments', label: 'Payments', content: <PaymentsSection id={data.id} /> },
          { value: 'attempts', label: 'Exam attempts', content: <AttemptsSection id={data.id} /> },
          { value: 'results', label: 'Results', content: <ResultsSection id={data.id} /> },
          { value: 'proctoring', label: 'Proctoring', content: <ProctoringSection id={data.id} /> },
          { value: 'history', label: 'Audit history', content: <HistorySection id={data.id} /> },
        ]}
      />

      <StudentStatusDialog
        target={statusTarget}
        onClose={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ProfileSection({ student }: { student: StudentDetail }) {
  return (
    <Card as="section" aria-label="Profile">
      <dl className={styles.facts}>
        <Fact label="Student ID">{student.id}</Fact>
        <Fact label="Full name">{student.name}</Fact>
        <Fact label="Email address">
          {student.email} {student.emailVerified ? '(verified)' : '(not verified)'}
        </Fact>
        <Fact label="Mobile number">
          {student.mobile} {student.mobileVerified ? '(verified)' : '(not verified)'}
        </Fact>
        <Fact label="Date of birth">{formatDate(student.dateOfBirth)}</Fact>
        <Fact label="Grade">{student.grade}</Fact>
        <Fact label="School">
          {student.school
            ? `${student.school.name} (${student.school.code})`
            : student.schoolNameOther
              ? `${student.schoolNameOther} (not listed)`
              : 'Not set'}
        </Fact>
        <Fact label="Category">
          {student.category?.name ??
            `Awaiting review${student.categoryReviewReason === 'MULTIPLE_MATCHING_CATEGORIES' ? ' (several categories match)' : ' (no category matches)'}`}
        </Fact>
        <Fact label="Account status">
          <StudentStatusBadge status={student.status} />
        </Fact>
        <Fact label="Registered">{formatDateTime(student.registeredAt)}</Fact>
        <Fact label="Parent / guardian">{student.parentGuardianName}</Fact>
        <Fact label="Address">{student.address}</Fact>
      </dl>
    </Card>
  );
}

/** Loading, error-with-retry and empty states shared by the record sections. */
function SectionState({
  query,
  empty,
  children,
}: {
  query: { isPending: boolean; isError: boolean; isFetching: boolean; refetch: () => unknown };
  empty: boolean;
  children: ReactNode;
}) {
  if (query.isPending) return <Skeleton height="var(--size-control-lg)" />;
  if (query.isError) {
    return (
      <ErrorState
        title="This section could not be loaded"
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  if (empty) return <EmptyState title="Nothing recorded yet" />;
  return <>{children}</>;
}

function Truncated({ truncated }: { truncated: boolean }) {
  return truncated ? <p className={styles.muted}>Showing the 100 most recent records.</p> : null;
}

function PaymentsSection({ id }: { id: string }) {
  const payments = useStudentSection(id, 'payments');
  const items = payments.data?.items ?? [];
  return (
    <Card as="section" aria-label="Payments">
      <SectionState query={payments} empty={items.length === 0}>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className="srOnly">Payments</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Purpose</th>
                <th scope="col">Amount</th>
                <th scope="col">Refunded</th>
                <th scope="col">Status</th>
                <th scope="col">Paid</th>
              </tr>
            </thead>
            <tbody>
              {items.map((payment) => (
                <tr key={payment.id}>
                  <td>{formatDateTime(payment.createdAt)}</td>
                  <td>
                    {payment.purpose === 'REGISTRATION_FEE' ? 'Registration fee' : 'Exam fee'}
                    {payment.exam ? ` · ${payment.exam.title}` : ''}
                  </td>
                  <td>{formatMoney(payment.amount, payment.currency)}</td>
                  <td>{formatMoney(payment.amountRefunded, payment.currency)}</td>
                  <td>{payment.status.toLowerCase().replaceAll('_', ' ')}</td>
                  <td>{formatDateTime(payment.paidAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Truncated truncated={payments.data?.truncated ?? false} />
      </SectionState>
    </Card>
  );
}

function AttemptsSection({ id }: { id: string }) {
  const attempts = useStudentSection(id, 'attempts');
  const items = attempts.data?.items ?? [];
  return (
    <Card as="section" aria-label="Exam attempts">
      <SectionState query={attempts} empty={items.length === 0}>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className="srOnly">Exam attempts</caption>
            <thead>
              <tr>
                <th scope="col">Exam</th>
                <th scope="col">Attempt</th>
                <th scope="col">Status</th>
                <th scope="col">Started</th>
                <th scope="col">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {items.map((attempt) => (
                <tr key={attempt.id}>
                  <td>
                    {attempt.exam.title} <span className={styles.muted}>{attempt.exam.code}</span>
                  </td>
                  <td>{attempt.attemptNumber}</td>
                  <td>
                    {attempt.status.toLowerCase().replaceAll('_', ' ')}
                    {attempt.disqualifiedReason ? ` (${attempt.disqualifiedReason})` : ''}
                  </td>
                  <td>{formatDateTime(attempt.startedAt)}</td>
                  <td>{formatDateTime(attempt.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Truncated truncated={attempts.data?.truncated ?? false} />
      </SectionState>
    </Card>
  );
}

function ResultsSection({ id }: { id: string }) {
  const results = useStudentSection(id, 'results');
  const items = results.data?.items ?? [];
  return (
    <Card as="section" aria-label="Results">
      <SectionState query={results} empty={items.length === 0}>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className="srOnly">Results</caption>
            <thead>
              <tr>
                <th scope="col">Exam</th>
                <th scope="col">Marks</th>
                <th scope="col">Percentage</th>
                <th scope="col">Rank</th>
                <th scope="col">Outcome</th>
                <th scope="col">Published</th>
              </tr>
            </thead>
            <tbody>
              {items.map((result) => (
                <tr key={result.id}>
                  <td>{result.exam.title}</td>
                  <td>
                    {result.marksObtained} / {result.totalMarks}
                  </td>
                  <td>{result.percentage}%</td>
                  <td>{result.rank ?? '—'}</td>
                  <td>{result.outcome.toLowerCase()}</td>
                  <td>
                    {result.publishedAt
                      ? formatDate(result.publishedAt)
                      : `Not published (${result.status.toLowerCase()})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Truncated truncated={results.data?.truncated ?? false} />
      </SectionState>
    </Card>
  );
}

function ProctoringSection({ id }: { id: string }) {
  const proctoring = useStudentSection(id, 'proctoring');
  const flagged = proctoring.data?.flaggedSnapshots ?? [];
  const events = proctoring.data?.events ?? [];
  return (
    <Card as="section" aria-label="Proctoring">
      <SectionState query={proctoring} empty={flagged.length === 0 && events.length === 0}>
        <div className={styles.form}>
          {flagged.length > 0 && (
            <div className={styles.scroll}>
              <table className={styles.table}>
                <caption>Flagged snapshots</caption>
                <thead>
                  <tr>
                    <th scope="col">Captured</th>
                    <th scope="col">Exam</th>
                    <th scope="col">Flags</th>
                    <th scope="col">Review</th>
                  </tr>
                </thead>
                <tbody>
                  {flagged.map((snapshot) => (
                    <tr key={snapshot.id}>
                      <td>{formatDateTime(snapshot.capturedAt)}</td>
                      <td>{snapshot.exam.title}</td>
                      <td>
                        {snapshot.flags
                          .map((flag) => flag.toLowerCase().replaceAll('_', ' '))
                          .join(', ')}
                      </td>
                      <td>
                        {snapshot.reviewStatus.toLowerCase()}
                        {snapshot.reviewNote ? ` · ${snapshot.reviewNote}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {events.length > 0 && (
            <div className={styles.scroll}>
              <table className={styles.table}>
                <caption>Proctoring events</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Exam</th>
                    <th scope="col">Event</th>
                    <th scope="col">Severity</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((event) => (
                    <tr key={event.id}>
                      <td>{formatDateTime(event.occurredAt)}</td>
                      <td>{event.exam.title}</td>
                      <td>{event.eventType.toLowerCase().replaceAll('_', ' ')}</td>
                      <td>{event.severity.toLowerCase()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Truncated truncated={proctoring.data?.truncated ?? false} />
        </div>
      </SectionState>
    </Card>
  );
}

const AUDIT_ACTIONS: Readonly<Record<string, string>> = {
  'students.profile.updated': 'Profile corrected',
  'students.account.deactivated': 'Account deactivated',
  'students.account.reactivated': 'Account reactivated',
  'students.account.merged-away': 'Merged into another account',
  'students.account.merged-into': 'Another account merged into this one',
  'students.change-request.submitted': 'Change requested by the student',
  'students.change-request.approved': 'Change request approved',
  'students.change-request.rejected': 'Change request rejected',
};

function HistorySection({ id }: { id: string }) {
  const history = useStudentSection(id, 'history');
  const changes = history.data?.profileChanges ?? [];
  const audit = history.data?.audit;
  const show = (field: string, value: string | number | null) =>
    value === null ? '—' : field === 'dateOfBirth' ? formatDate(String(value)) : String(value);
  return (
    <Card as="section" aria-label="Audit history">
      <SectionState
        query={history}
        empty={
          changes.length === 0 && (audit?.entries.length ?? 0) === 0 && audit?.available !== false
        }
      >
        <div className={styles.form}>
          {changes.length > 0 && (
            <ol className={styles.history} aria-label="Profile changes">
              {changes.map((entry) => (
                <li key={entry.id} className={styles.historyItem}>
                  <span className={styles.name}>
                    {entry.source === 'CHANGE_REQUEST'
                      ? 'Change request applied'
                      : 'Profile corrected'}
                  </span>
                  <span className={styles.muted}>
                    {formatDateTime(entry.createdAt)} · {entry.changedBy.name ?? 'An administrator'}
                  </span>
                  {entry.changes.map((change) => (
                    <span key={change.field}>
                      {FIELD_LABELS[change.field]}:{' '}
                      {change.field === 'schoolId'
                        ? 'changed'
                        : `${show(change.field, change.from)} → ${show(change.field, change.to)}`}
                    </span>
                  ))}
                  {entry.categoryBefore &&
                    entry.categoryAfter &&
                    entry.categoryBefore.id !== entry.categoryAfter.id && (
                      <span>
                        Category: {entry.categoryBefore.name ?? 'awaiting review'} →{' '}
                        {entry.categoryAfter.name ?? 'awaiting review'}
                      </span>
                    )}
                  <span className={styles.muted}>Reason: {entry.reason}</span>
                </li>
              ))}
            </ol>
          )}
          {audit && !audit.available && (
            <p className={styles.muted}>
              This environment keeps the audit trail in its logs only, so other actions cannot be
              shown here.
            </p>
          )}
          {audit && audit.entries.length > 0 && (
            <ol className={styles.history} aria-label="Administrative actions">
              {audit.entries.map((entry) => (
                <li key={entry.id} className={styles.historyItem}>
                  <span className={styles.name}>{AUDIT_ACTIONS[entry.action] ?? entry.action}</span>
                  <span className={styles.muted}>
                    {formatDateTime(entry.occurredAt)} · {entry.actor.name ?? 'System'}
                  </span>
                  {typeof entry.details.reason === 'string' && (
                    <span className={styles.muted}>Reason: {entry.details.reason}</span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </SectionState>
    </Card>
  );
}

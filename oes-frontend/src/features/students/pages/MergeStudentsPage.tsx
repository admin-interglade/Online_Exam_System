import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { GitMerge } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Textarea } from '@/components/inputs/Textarea';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useMergePreview, useMergeStudents, useStudent } from '@/hooks/use-student-admin-queries';
import { type MergeResult, type StudentSummary } from '@/types/students';

import { StudentPicker } from '../components/StudentPicker';
import { actionFailure } from '../errors';
import { formatDate, MOVED_LABELS, shortId, STATUS_LABELS } from '../labels';
import { STUDENT_PATHS } from '../paths';

import styles from '../Students.module.css';

const CONFIRM_WORD = 'MERGE';

function Profile({ title, student }: { title: string; student: StudentSummary }) {
  return (
    <Card as="section" aria-label={title} title={title}>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Name</dt>
          <dd>{student.name}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Student ID</dt>
          <dd>{shortId(student.id)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Email</dt>
          <dd>{student.email}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Mobile</dt>
          <dd>{student.mobile}</dd>
        </div>
        <div className={styles.fact}>
          <dt>School</dt>
          <dd>{student.school?.name ?? student.schoolNameOther ?? 'Not set'}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Grade · status</dt>
          <dd>
            {student.grade} · {STATUS_LABELS[student.status]}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Registered</dt>
          <dd>{formatDate(student.registeredAt)}</dd>
        </div>
      </dl>
    </Card>
  );
}

/**
 * Merge a duplicate account into the account that stays. The backend moves the records in one
 * transaction and refuses conflicting merges; this page only chooses, previews and confirms.
 */
export function MergeStudentsPage() {
  const [searchParams] = useSearchParams();
  const initialSource = searchParams.get('source');
  const sourceFromUrl = useStudent(initialSource ?? '');
  const [picked, setPicked] = useState<StudentSummary | null>(null);
  const [cleared, setCleared] = useState(false);
  // The duplicate named in the URL is preselected until the admin changes it.
  const source = picked ?? (cleared ? null : (sourceFromUrl.data ?? null));
  const setSource = (student: StudentSummary | null) => {
    setPicked(student);
    setCleared(student === null);
  };
  const [target, setTarget] = useState<StudentSummary | null>(null);
  const [identity, setIdentity] = useState('');
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<MergeResult | null>(null);
  const preview = useMergePreview(source?.id ?? null, target?.id ?? null);
  const merge = useMergeStudents();

  const ready =
    preview.data?.canMerge === true &&
    verified &&
    identity.trim().length >= 5 &&
    reason.trim().length >= 5 &&
    !merge.isPending;

  if (result) {
    return (
      <div className={styles.page}>
        <PageHeader title="Accounts merged" />
        <Alert status="success" title="Merge complete">
          {result.source.name} was merged into{' '}
          <Link to={STUDENT_PATHS.detail(result.target.id)}>{result.target.name}</Link>. Moved:{' '}
          {Object.entries(result.moved)
            .filter(([key]) => key in MOVED_LABELS)
            .map(([key, value]) => `${MOVED_LABELS[key] ?? key} ${String(value)}`)
            .join(', ')}
          . The duplicate account is deactivated and kept for reference.
        </Alert>
        <Link to={STUDENT_PATHS.list}>Back to students</Link>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Merge duplicate accounts"
        description="Moves payments, registrations, attempts and results from the duplicate to the account that stays. Nothing is deleted."
        breadcrumbs={<Link to={STUDENT_PATHS.list}>Back to students</Link>}
      />
      <div className={styles.compare}>
        <Card>
          <StudentPicker
            legend="Duplicate account (will be closed)"
            selected={source}
            excludeIds={target ? [target.id] : []}
            onSelect={setSource}
            disabled={merge.isPending}
          />
        </Card>
        <Card>
          <StudentPicker
            legend="Account that stays"
            selected={target}
            excludeIds={source ? [source.id] : []}
            onSelect={setTarget}
            disabled={merge.isPending}
          />
        </Card>
      </div>

      {source && target && (
        <>
          {preview.isPending ? (
            <Skeleton height="var(--size-modal-sm)" />
          ) : preview.isError ? (
            <ErrorState
              title="The merge could not be checked"
              message={actionFailure(preview.error)}
              onRetry={() => void preview.refetch()}
            />
          ) : (
            <>
              <div className={styles.compare}>
                <Profile title="Duplicate account" student={preview.data.source} />
                <Profile title="Account that stays" student={preview.data.target} />
              </div>
              <Card
                as="section"
                aria-label="What moves"
                title="What moves to the account that stays"
              >
                <ul>
                  {Object.entries(preview.data.toMove).map(([key, value]) => (
                    <li key={key}>
                      {MOVED_LABELS[key] ?? key}: {value}
                    </li>
                  ))}
                </ul>
              </Card>
              {preview.data.conflicts.length > 0 && (
                <Alert status="error" title="These accounts cannot be merged yet">
                  <ul>
                    {preview.data.conflicts.map((conflict) => (
                      <li key={conflict.code}>{conflict.message}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              {preview.data.canMerge && (
                <Card as="section" aria-label="Confirm identity" title="Identity verification">
                  <div className={styles.form}>
                    <Textarea
                      label="How did you verify both accounts are the same student?"
                      required
                      rows={2}
                      maxLength={500}
                      value={identity}
                      onChange={(event) => {
                        setIdentity(event.target.value);
                      }}
                    />
                    <Textarea
                      label="Reason for the merge"
                      required
                      rows={2}
                      maxLength={500}
                      value={reason}
                      onChange={(event) => {
                        setReason(event.target.value);
                      }}
                    />
                    <Checkbox
                      label="I confirm both accounts belong to the same student"
                      checked={verified}
                      onChange={(event) => {
                        setVerified(event.target.checked);
                      }}
                    />
                    {failure && (
                      <Alert status="error" title="Not merged">
                        {failure}
                      </Alert>
                    )}
                    <div className={styles.actions}>
                      <Button
                        variant="danger"
                        leadingIcon={<GitMerge aria-hidden="true" />}
                        disabled={!ready}
                        loading={merge.isPending}
                        onClick={() => {
                          setConfirming(true);
                        }}
                      >
                        Merge accounts
                      </Button>
                    </div>
                  </div>
                </Card>
              )}
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirming}
        tone="danger"
        title={`Merge ${source?.name ?? ''} into ${target?.name ?? ''}?`}
        description={`The duplicate account is closed and its records move to the account that stays. This cannot be undone from the screen. Type ${CONFIRM_WORD} to confirm.`}
        confirmationText={CONFIRM_WORD}
        confirmLabel="Merge accounts"
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={async () => {
          if (!source || !target) return;
          setFailure(null);
          setResult(
            await merge.mutateAsync({
              sourceStudentId: source.id,
              targetStudentId: target.id,
              reason: reason.trim(),
              identityVerification: identity.trim(),
              confirm: true,
            }),
          );
          setConfirming(false);
        }}
        onError={(error) => {
          setConfirming(false);
          setFailure(actionFailure(error));
          void preview.refetch();
        }}
      />
    </div>
  );
}

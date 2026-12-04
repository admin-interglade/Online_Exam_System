import { useState } from 'react';
import { Link } from 'react-router';
import { ShieldCheck } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { formatDateTime, RELATIONSHIP_LABELS } from '@/features/school-students/labels';
import { useGiveGuardianConsent, useOwnGuardianConsent } from '@/hooks/use-school-students-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type GuardianRelationship, type OwnConsent } from '@/types/school-students';

import styles from '@/features/school-students/SchoolStudents.module.css';

const NAME_MIN = 2;
const NAME_MAX = 100;

/**
 * Guardian consent for a student registered by their school: the guardian reads the statement,
 * gives their name and relationship, and accepts. Recorded once, with the statement's version.
 */
export function GuardianConsentPage() {
  const consent = useOwnGuardianConsent();
  const header = (
    <PageHeader
      title="Guardian consent"
      description="Students under 18 who were registered by their school need a parent or guardian’s consent."
    />
  );

  if (consent.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {header}
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (consent.isError) {
    return (
      <div className={styles.page}>
        {header}
        <ErrorState
          title="The consent form could not be loaded"
          onRetry={() => void consent.refetch()}
          retrying={consent.isFetching}
        />
      </div>
    );
  }
  return (
    <div className={styles.page}>
      {header}
      {consent.data.status === 'PENDING' ? (
        <ConsentForm consent={consent.data} />
      ) : (
        <ConsentState consent={consent.data} />
      )}
    </div>
  );
}

function ConsentState({ consent }: { consent: OwnConsent }) {
  if (consent.status === 'GIVEN') {
    return (
      <Alert status="success" title="Consent given">
        {consent.guardianName ?? 'Your guardian'}
        {consent.guardianRelationship
          ? ` (${RELATIONSHIP_LABELS[consent.guardianRelationship]})`
          : ''}{' '}
        gave consent on {formatDateTime(consent.givenAt)}.{' '}
        <Link to={ROUTES.DASHBOARD}>Go to your dashboard</Link>
      </Alert>
    );
  }
  return (
    <Alert status="info" title="No consent needed">
      Your account does not need a guardian’s consent.{' '}
      <Link to={ROUTES.DASHBOARD}>Go to your dashboard</Link>
    </Alert>
  );
}

function ConsentForm({ consent }: { consent: OwnConsent }) {
  const give = useGiveGuardianConsent();
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState<GuardianRelationship | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; relationship?: string; accepted?: string }>(
    {},
  );

  const submit = () => {
    const trimmed = name.trim();
    const next: typeof errors = {};
    if (trimmed.length < NAME_MIN) next.name = 'Enter the parent or guardian’s full name.';
    if (!relationship) next.relationship = 'Choose how they are related to you.';
    if (!accepted) next.accepted = 'The parent or guardian must accept the statement.';
    setErrors(next);
    if (Object.keys(next).length > 0 || !relationship) return;
    give.mutate({
      guardianName: trimmed,
      guardianRelationship: relationship,
      accepted: true,
      version: consent.version,
    });
  };

  const failure = give.isError ? normalizeApiError(give.error) : null;

  return (
    <Card as="section" aria-label="Consent statement">
      <form
        noValidate
        className={styles.form}
        aria-label="Guardian consent"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className={styles.statement}>{consent.statement}</p>
        <span className={styles.muted}>Statement version {consent.version}</span>
        <div className={styles.fields}>
          <TextInput
            label="Parent or guardian’s full name"
            name="guardianName"
            required
            maxLength={NAME_MAX}
            value={name}
            error={errors.name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <RadioGroup
            legend="Relationship to the student"
            name="guardianRelationship"
            required
            options={consent.relationships.map((value) => ({
              value,
              label: RELATIONSHIP_LABELS[value],
            }))}
            value={relationship}
            error={errors.relationship}
            onChange={(value) => {
              setRelationship(value as GuardianRelationship);
            }}
          />
        </div>
        <Checkbox
          label="I am the student’s parent or guardian and I accept this statement."
          checked={accepted}
          error={errors.accepted}
          onChange={(event) => {
            setAccepted(event.target.checked);
          }}
        />
        {failure && (
          <Alert status="error" title="Consent was not recorded">
            {failure.kind === 'conflict'
              ? 'The statement changed. Reload the page, read the new statement and try again.'
              : failure.userMessage}
          </Alert>
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            loading={give.isPending}
            leadingIcon={<ShieldCheck aria-hidden="true" />}
          >
            Give consent
          </Button>
        </div>
      </form>
    </Card>
  );
}

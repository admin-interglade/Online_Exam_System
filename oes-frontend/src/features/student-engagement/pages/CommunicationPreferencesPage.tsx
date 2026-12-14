import { type SyntheticEvent, useState } from 'react';
import { Link } from 'react-router';
import { Save } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Toggle } from '@/components/inputs/Toggle';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useCommunicationPreferences,
  useSaveCommunicationPreferences,
} from '@/hooks/use-engagement';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type CommunicationPreferences } from '@/types/engagement';

import {
  ALWAYS_SENT_TEXT,
  PREFERENCE_KEYS,
  PREFERENCE_TEXT,
  samePreferences,
  saveFailure,
} from '../engagement-model';

import styles from '../StudentEngagement.module.css';

/** The signed-in student's own email, SMS and in-app switches for reminders and tips. */
export function CommunicationPreferencesPage() {
  const preferences = useCommunicationPreferences();

  if (preferences.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label="Loading your preferences">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (preferences.isError) {
    const kind = normalizeApiError(preferences.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Communication preferences" />
        <ErrorState
          title="Your preferences could not be loaded"
          message={
            kind === 'forbidden' ? 'You do not have permission to view this page.' : undefined
          }
          onRetry={kind === 'forbidden' ? undefined : () => void preferences.refetch()}
          retrying={preferences.isFetching}
        />
      </div>
    );
  }
  // The form starts again from whatever the server saved last.
  return <PreferencesForm key={JSON.stringify(preferences.data)} saved={preferences.data} />;
}

function PreferencesForm({ saved }: { saved: CommunicationPreferences }) {
  const notify = useNotify();
  const save = useSaveCommunicationPreferences();
  const [values, setValues] = useState<CommunicationPreferences>(saved);
  const [failure, setFailure] = useState<string | null>(null);
  const dirty = !samePreferences(values, saved);

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty || save.isPending) return;
    setFailure(null);
    save.mutate(values, {
      onSuccess: () => {
        notify.success('Your communication preferences were updated.', {
          title: 'Preferences saved',
        });
      },
      onError: (error) => {
        setFailure(saveFailure(error));
      },
    });
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Communication preferences"
        description="Choose how we may remind you and share tips about your studies."
        actions={<Link to={ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS}>Your messages</Link>}
      />
      <form
        noValidate
        aria-label="Communication preferences"
        aria-busy={save.isPending}
        onSubmit={submit}
      >
        <Card as="section" aria-label="Your choices" title="Your choices">
          <div className={styles.column}>
            {PREFERENCE_KEYS.map((key) => (
              <Toggle
                key={key}
                label={PREFERENCE_TEXT[key].label}
                description={PREFERENCE_TEXT[key].description}
                checked={values[key]}
                disabled={save.isPending}
                onChange={(event) => {
                  setFailure(null);
                  setValues((current) => ({ ...current, [key]: event.target.checked }));
                }}
              />
            ))}
            {failure && (
              <Alert status="error" title="Preferences not saved">
                {failure} Your choices are still shown above.
              </Alert>
            )}
            <div className={styles.actions}>
              <Button
                variant="tertiary"
                disabled={!dirty || save.isPending}
                onClick={() => {
                  setValues(saved);
                  setFailure(null);
                }}
              >
                Discard changes
              </Button>
              <Button
                type="submit"
                loading={save.isPending}
                disabled={!dirty}
                leadingIcon={<Save aria-hidden="true" />}
              >
                {save.isPending ? 'Saving…' : 'Save preferences'}
              </Button>
            </div>
          </div>
        </Card>
      </form>
      <Alert status="info" title="Always sent">
        {ALWAYS_SENT_TEXT}
      </Alert>
    </div>
  );
}

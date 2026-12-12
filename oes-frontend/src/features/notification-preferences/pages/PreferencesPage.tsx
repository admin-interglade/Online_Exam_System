import { type SyntheticEvent, useState } from 'react';
import { Link } from 'react-router';
import { Lock, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Toggle } from '@/components/inputs/Toggle';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type NotificationPreferences, type PreferenceValues } from '@/types/messaging';

import { STUDENT_NOTIFICATION_PATHS } from '../paths';
import {
  CHANNEL_OF,
  formatDateTime,
  PREFERENCE_KEYS,
  PREFERENCE_TEXT,
  sameValues,
  saveFailure,
} from '../preferences-model';

import styles from '../NotificationPreferences.module.css';

/** The signed-in student's own switches, and the notifications that are always sent. */
export function PreferencesPage() {
  const preferences = useNotificationPreferences();

  if (preferences.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (preferences.isError) {
    const kind = normalizeApiError(preferences.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Notification preferences" />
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
  return (
    <PreferencesForm
      // The form starts again from whatever the backend returned last.
      key={JSON.stringify(preferences.data.preferences)}
      saved={preferences.data}
    />
  );
}

function PreferencesForm({ saved }: { saved: NotificationPreferences }) {
  const notify = useNotify();
  const update = useUpdateNotificationPreferences();
  const [values, setValues] = useState<PreferenceValues>(saved.preferences);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const dirty = !sameValues(values, saved.preferences);

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty || update.isPending) return;
    setFailure(null);
    update.mutate(values, {
      onSuccess: () => {
        setConfirmed(true);
        notify.success('Your notification preferences were updated.', {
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
        title="Notification preferences"
        description="Choose how the portal may contact you. Some notifications are always sent to keep your account safe."
        actions={<Link to={STUDENT_NOTIFICATION_PATHS.history}>View notification history</Link>}
      />
      <form
        noValidate
        aria-label="Notification preferences"
        aria-busy={update.isPending}
        onSubmit={submit}
      >
        <Card
          as="section"
          aria-label="Your choices"
          title="Your choices"
          description={
            saved.updatedAt
              ? `Last changed ${formatDateTime(saved.updatedAt)}.`
              : 'You have not changed these yet; the defaults apply.'
          }
        >
          <div className={styles.column}>
            {PREFERENCE_KEYS.map((key) => {
              const channel = CHANNEL_OF[key];
              const unavailable =
                channel !== undefined && saved.unavailableChannels.includes(channel);
              return (
                <Toggle
                  key={key}
                  label={PREFERENCE_TEXT[key].label}
                  description={
                    unavailable
                      ? `${PREFERENCE_TEXT[key].description} Your organization does not use this channel at the moment; your choice is kept for when it does.`
                      : PREFERENCE_TEXT[key].description
                  }
                  checked={values[key]}
                  disabled={update.isPending}
                  onChange={(event) => {
                    setConfirmed(false);
                    setFailure(null);
                    setValues((current) => ({ ...current, [key]: event.target.checked }));
                  }}
                />
              );
            })}
            {failure && (
              <Alert status="error" title="Preferences not saved">
                {failure} Your choices are still shown above.
              </Alert>
            )}
            {confirmed && !dirty && (
              <Alert status="success" title="Preferences saved">
                Your choices apply to every notification created from now on.
              </Alert>
            )}
            <div className={styles.actions}>
              <Button
                variant="tertiary"
                disabled={!dirty || update.isPending}
                onClick={() => {
                  setValues(saved.preferences);
                  setFailure(null);
                }}
              >
                Discard changes
              </Button>
              <Button
                type="submit"
                loading={update.isPending}
                disabled={!dirty}
                leadingIcon={<Save aria-hidden="true" />}
              >
                {update.isPending ? 'Saving…' : 'Save preferences'}
              </Button>
            </div>
          </div>
        </Card>
      </form>
      <Card
        as="section"
        aria-label="Always sent"
        title="Always sent"
        description="These keep your account secure and cannot be switched off, whatever you choose above."
      >
        {saved.mandatory.length === 0 ? (
          <p className={styles.muted}>No notification is mandatory at the moment.</p>
        ) : (
          <ul className={styles.mandatory}>
            {saved.mandatory.map((item) => (
              <li key={item.code} className={styles.mandatoryItem}>
                <span className={styles.name}>
                  {item.label}{' '}
                  <Badge tone="neutral" size="sm" icon={<Lock />}>
                    Always on
                  </Badge>
                </span>
                <span className={styles.muted}>{item.description}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

import { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { CheckboxGroup } from '@/components/inputs/CheckboxGroup';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useAccess } from '@/hooks/use-access';
import { useReminderSettings, useUpdateReminderSettings } from '@/hooks/use-broadcast-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type BroadcastChannel, type ReminderSettings } from '@/types/broadcasts';

import { formatDateTime } from '../broadcast-labels';
import {
  describeHours,
  type ReminderDraft,
  reminderErrors,
  toReminderInput,
} from '../reminder-model';

import styles from '../Broadcasts.module.css';

/** When registered students are reminded of an exam, and on which channels. */
export function ReminderSettingsPage() {
  const settings = useReminderSettings();
  if (settings.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }
  if (settings.isError) {
    const kind = normalizeApiError(settings.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="Exam reminders" />
        <ErrorState
          title="The reminder settings could not be loaded"
          message={
            kind === 'forbidden' ? 'You do not have permission to view exam reminders.' : undefined
          }
          onRetry={kind === 'forbidden' ? undefined : () => void settings.refetch()}
          retrying={settings.isFetching}
        />
      </div>
    );
  }
  return <ReminderForm key={settings.data.updatedAt ?? 'new'} settings={settings.data} />;
}

function ReminderForm({ settings }: { settings: ReminderSettings }) {
  const can = useAccess();
  const canManage = can({ allPermissions: ['broadcasts:manage'] });
  const notify = useNotify();
  const save = useUpdateReminderSettings();
  const { limits } = settings;
  const [draft, setDraft] = useState<ReminderDraft>({
    enabled: settings.enabled,
    intervals: settings.intervalsHours.map(String),
    channels: settings.channels,
  });
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const errors = reminderErrors(draft, limits);
  const invalid =
    errors.intervals.some(Boolean) || errors.list !== null || errors.channels !== null;
  const dirty =
    draft.enabled !== settings.enabled ||
    draft.intervals.join(',') !== settings.intervalsHours.map(String).join(',') ||
    [...draft.channels].sort().join(',') !== [...settings.channels].sort().join(',');

  const persist = async () => {
    setFailure(null);
    const saved = await save.mutateAsync(toReminderInput(draft));
    setConfirming(false);
    notify.success(
      saved.enabled
        ? 'Students are reminded automatically at the saved intervals.'
        : 'Automatic exam reminders are switched off.',
      { title: 'Exam reminders saved' },
    );
  };
  const failed = (error: unknown) => {
    setConfirming(false);
    const kind = normalizeApiError(error).kind;
    setFailure(
      kind === 'validation'
        ? 'The server did not accept these settings. Check the intervals and channels.'
        : kind === 'forbidden'
          ? 'You do not have permission to change exam reminders.'
          : 'The settings could not be saved. Try again.',
    );
  };
  const submit = () => {
    setShowErrors(true);
    if (invalid) return;
    // Switching reminders on or off changes what students receive: confirm it.
    if (draft.enabled !== settings.enabled) setConfirming(true);
    else void persist().catch(failed);
  };
  const setInterval = (index: number, value: string) => {
    setDraft((current) => ({
      ...current,
      intervals: current.intervals.map((item, position) => (position === index ? value : item)),
    }));
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exam reminders"
        description="Students with a confirmed registration are reminded automatically before an exam starts. Each reminder is sent once."
      />
      {!canManage && (
        <Alert status="info" title="Read-only">
          You can view these settings but not change them.
        </Alert>
      )}
      <form
        noValidate
        aria-label="Exam reminder settings"
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Card>
          <div className={styles.column}>
            <Toggle
              label="Send automatic exam reminders"
              description="When off, no reminders are sent. Reminders already sent are not affected."
              checked={draft.enabled}
              disabled={!canManage}
              onChange={(event) => {
                setDraft((current) => ({ ...current, enabled: event.target.checked }));
              }}
            />
            <fieldset className={styles.column} disabled={!canManage}>
              <legend className={styles.name}>Reminder intervals</legend>
              <p className={styles.muted}>
                Hours before the exam starts ({String(limits.minHours)} to {String(limits.maxHours)}
                ). Up to {String(limits.maxIntervals)} intervals. When several are due at once, only
                the shortest is sent.
              </p>
              <ul className={styles.intervals}>
                {draft.intervals.map((value, index) => (
                  // The position is the identity of an interval row while it is being edited.
                  <li key={index} className={styles.interval}>
                    <TextInput
                      label={`Interval ${String(index + 1)} (hours)`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={value}
                      helperText={describeHours(value)}
                      error={showErrors ? (errors.intervals[index] ?? undefined) : undefined}
                      onChange={(event) => {
                        setInterval(index, event.target.value);
                      }}
                    />
                    <Button
                      variant="tertiary"
                      leadingIcon={<Trash2 aria-hidden="true" />}
                      aria-label={`Remove interval ${String(index + 1)}`}
                      onClick={() => {
                        setDraft((current) => ({
                          ...current,
                          intervals: current.intervals.filter((_, position) => position !== index),
                        }));
                      }}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              {draft.intervals.length === 0 && <p className={styles.muted}>No intervals yet.</p>}
              {showErrors && errors.list !== null && <Alert status="error">{errors.list}</Alert>}
              <div>
                <Button
                  variant="secondary"
                  leadingIcon={<Plus aria-hidden="true" />}
                  disabled={draft.intervals.length >= limits.maxIntervals}
                  onClick={() => {
                    setDraft((current) => ({ ...current, intervals: [...current.intervals, ''] }));
                  }}
                >
                  Add interval
                </Button>
              </div>
            </fieldset>
            <CheckboxGroup
              legend="Channels"
              orientation="horizontal"
              disabled={!canManage}
              options={settings.availableChannels.map((item) => ({
                value: item.code,
                label: item.label,
              }))}
              helperText="Email and SMS need an active “Exam reminder” template."
              value={draft.channels}
              error={showErrors ? (errors.channels ?? undefined) : undefined}
              onChange={(value) => {
                setDraft((current) => ({ ...current, channels: value as BroadcastChannel[] }));
              }}
            />
            {settings.updatedAt !== null && (
              <p className={styles.muted}>
                Last changed {formatDateTime(settings.updatedAt)}
                {settings.updatedBy ? ` by ${settings.updatedBy}` : ''}.
              </p>
            )}
          </div>
        </Card>
        {failure !== null && (
          <Alert status="error" title="Settings not saved">
            {failure}
          </Alert>
        )}
        {canManage && (
          <div className={styles.actions}>
            <Button
              type="submit"
              size="lg"
              loading={save.isPending}
              disabled={!dirty}
              leadingIcon={<Save aria-hidden="true" />}
            >
              {save.isPending ? 'Saving…' : 'Save settings'}
            </Button>
          </div>
        )}
      </form>
      <ConfirmDialog
        open={confirming}
        title={draft.enabled ? 'Switch exam reminders on?' : 'Switch exam reminders off?'}
        confirmLabel={draft.enabled ? 'Switch reminders on' : 'Switch reminders off'}
        description={
          draft.enabled
            ? 'Registered students will be reminded before every upcoming exam at the saved intervals.'
            : 'No further reminders will be sent until reminders are switched on again.'
        }
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={persist}
        onError={failed}
      />
    </div>
  );
}

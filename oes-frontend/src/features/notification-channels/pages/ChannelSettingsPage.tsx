import { type ReactNode, type SyntheticEvent, useState } from 'react';
import { Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { UnsavedChangesDialog } from '@/components/forms/UnsavedChangesDialog';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useChannelSettings, useUpdateChannelSettings } from '@/hooks/use-messaging-queries';
import { useNotify } from '@/hooks/use-notify';
import { useUnsavedChangesWarning } from '@/hooks/use-unsaved-changes-warning';
import { normalizeApiError } from '@/services/api/api-error';
import { type ChannelSettings } from '@/types/messaging';

import {
  type ChannelErrors,
  type ChannelValues,
  DLT_LABEL,
  formatDateTime,
  isDirty,
  saveFailure,
  serverErrors,
  switchChanges,
  toInput,
  validate,
  valuesFrom,
  WEBHOOK_LABEL,
} from '../channel-model';

import styles from '../NotificationChannels.module.css';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fact}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const onOff = (enabled: boolean) =>
  enabled ? <Badge tone="success">Enabled</Badge> : <Badge tone="neutral">Disabled</Badge>;

/** SMS and WhatsApp configuration and webhook health. Credentials are never shown or entered. */
export function ChannelSettingsPage() {
  const settings = useChannelSettings();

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
        <PageHeader title="Notification channels" />
        <ErrorState
          title="The channel configuration could not be loaded"
          message={
            kind === 'forbidden'
              ? 'You do not have permission to view the channel configuration.'
              : undefined
          }
          onRetry={kind === 'forbidden' ? undefined : () => void settings.refetch()}
          retrying={settings.isFetching}
        />
      </div>
    );
  }
  const data = settings.data;
  const dlt = DLT_LABEL[data.sms.dltStatus];
  const webhook = WEBHOOK_LABEL[data.webhook.status];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Notification channels"
        description="Which channels the portal sends on, and how the provider connection is doing. Provider credentials are managed outside the portal and are never shown here."
        actions={
          <Button
            variant="secondary"
            disabled={settings.isFetching}
            onClick={() => void settings.refetch()}
          >
            {settings.isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        }
      />
      <div className={styles.grid}>
        <Card as="section" aria-label="SMS" title="SMS">
          <dl className={styles.facts}>
            <Fact label="SMS">{onOff(data.sms.enabled)}</Fact>
            <Fact label="Provider">{data.sms.provider}</Fact>
            <Fact label="Sender ID">{data.sms.senderId ?? 'Not set'}</Fact>
            <Fact label="DLT entity ID">{data.sms.dltEntityId ?? 'Not set'}</Fact>
            <Fact label="DLT status">
              <span className={styles.column}>
                <span>
                  <Badge tone={dlt.tone}>{dlt.label}</Badge>
                </span>
                <span className={styles.muted}>{dlt.text}</span>
              </span>
            </Fact>
            <Fact label="Active SMS templates">
              {data.sms.activeTemplateCount.toLocaleString('en-IN')}
            </Fact>
          </dl>
        </Card>
        <Card as="section" aria-label="WhatsApp" title="WhatsApp">
          {data.whatsapp.available ? (
            <dl className={styles.facts}>
              <Fact label="WhatsApp">{onOff(data.whatsapp.enabled)}</Fact>
              <Fact label="Provider">{data.whatsapp.provider ?? '—'}</Fact>
              <Fact label="Templates approved by the provider">
                {data.whatsapp.approvedTemplateCount.toLocaleString('en-IN')}
              </Fact>
              <Fact label="Active templates">
                {data.whatsapp.activeTemplateCount.toLocaleString('en-IN')}
              </Fact>
            </dl>
          ) : (
            <p className={styles.muted}>
              This deployment has no WhatsApp integration. The channel cannot be enabled here.
            </p>
          )}
        </Card>
        <Card
          as="section"
          aria-label="Webhook health"
          title="Delivery callbacks"
          description="How delivery, read and failure reports from the provider reach the portal."
        >
          <dl className={styles.facts}>
            <Fact label="Webhook health">
              <span className={styles.column}>
                <span>
                  <Badge tone={webhook.tone}>{webhook.label}</Badge>
                </span>
                <span className={styles.muted}>{webhook.text}</span>
              </span>
            </Fact>
            <Fact label="Last callback received">
              {formatDateTime(data.webhook.lastReceivedAt)}
              {data.webhook.lastProvider && (
                <span className={styles.muted}> · {data.webhook.lastProvider}</span>
              )}
            </Fact>
          </dl>
        </Card>
        <Card as="section" aria-label="Last change" title="Last change">
          <dl className={styles.facts}>
            <Fact label="Changed">{formatDateTime(data.updatedAt)}</Fact>
            <Fact label="Changed by">{data.updatedBy ?? '—'}</Fact>
          </dl>
        </Card>
      </div>
      {data.canManage ? (
        <ChannelForm key={data.updatedAt ?? 'initial'} settings={data} />
      ) : (
        <Alert status="info">
          Only a Portal Admin can change the channel configuration. This page is read-only for you.
        </Alert>
      )}
    </div>
  );
}

function ChannelForm({ settings }: { settings: ChannelSettings }) {
  const notify = useNotify();
  const update = useUpdateChannelSettings();
  const [values, setValues] = useState<ChannelValues>(() => valuesFrom(settings));
  const [errors, setErrors] = useState<ChannelErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const dirty = isDirty(values, settings);
  const blocker = useUnsavedChangesWarning(dirty && !update.isPending);

  const set = (changes: Partial<ChannelValues>) => {
    setValues((current) => ({ ...current, ...changes }));
    setFailure(null);
  };

  /** One request per save; the response replaces the page's state. */
  const save = async () => {
    if (update.isPending) return;
    try {
      const saved = await update.mutateAsync(toInput(values));
      setValues(valuesFrom(saved));
      setErrors({});
      setFailure(null);
      notify.success('The channel configuration was saved.', { title: 'Saved' });
    } catch (error: unknown) {
      setErrors(serverErrors(error));
      setFailure(saveFailure(error));
      throw error;
    }
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (update.isPending) return;
    const problems = validate(values, settings);
    setErrors(problems);
    if (Object.keys(problems).length > 0) {
      setFailure('Check the highlighted fields and try again.');
      return;
    }
    const changes = switchChanges(values, settings);
    // Switching a channel on or off is confirmed first; other edits are saved directly.
    if (changes.length > 0) setConfirming(changes);
    else void save().catch(() => undefined);
  };

  return (
    <>
      <form
        noValidate
        aria-label="Channel configuration"
        aria-busy={update.isPending}
        onSubmit={submit}
      >
        <Card
          as="section"
          aria-label="Change the configuration"
          title="Change the configuration"
          description="Only these settings can be changed in the portal. Every change is recorded in the audit log."
        >
          <div className={styles.column}>
            <Toggle
              label="Send SMS"
              description="When off, no SMS is queued for any event."
              checked={values.smsEnabled}
              disabled={update.isPending}
              onChange={(event) => {
                set({ smsEnabled: event.target.checked });
              }}
            />
            {errors.smsEnabled && <Alert status="error">{errors.smsEnabled}</Alert>}
            <TextInput
              label="SMS sender ID"
              maxLength={11}
              autoComplete="off"
              helperText="The registered header shown as the sender: 3 to 11 letters or digits."
              required={values.smsEnabled && settings.sms.dltRequired}
              disabled={update.isPending}
              value={values.senderId}
              error={errors.senderId}
              onChange={(event) => {
                set({ senderId: event.target.value });
              }}
            />
            <TextInput
              label="DLT entity ID"
              maxLength={25}
              inputMode="numeric"
              autoComplete="off"
              helperText="The principal entity ID from the operator's DLT portal: 6 to 25 digits."
              required={values.smsEnabled && settings.sms.dltRequired}
              disabled={update.isPending}
              value={values.dltEntityId}
              error={errors.dltEntityId}
              onChange={(event) => {
                set({ dltEntityId: event.target.value });
              }}
            />
            <Toggle
              label="Send WhatsApp messages"
              description={
                settings.whatsapp.available
                  ? 'When off, no WhatsApp message is queued for any event.'
                  : 'Not available: this deployment has no WhatsApp integration.'
              }
              checked={values.whatsappEnabled}
              disabled={update.isPending || !settings.whatsapp.available}
              onChange={(event) => {
                set({ whatsappEnabled: event.target.checked });
              }}
            />
            {errors.whatsappEnabled && <Alert status="error">{errors.whatsappEnabled}</Alert>}
            {failure && (
              <Alert status="error" title="Not saved">
                {failure}
              </Alert>
            )}
            <div className={styles.actions}>
              <Button
                variant="tertiary"
                disabled={!dirty || update.isPending}
                onClick={() => {
                  setValues(valuesFrom(settings));
                  setErrors({});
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
                {update.isPending ? 'Saving…' : 'Save configuration'}
              </Button>
            </div>
          </div>
        </Card>
      </form>
      <ConfirmDialog
        open={confirming !== null}
        tone={
          (settings.sms.enabled && !values.smsEnabled) ||
          (settings.whatsapp.enabled && !values.whatsappEnabled)
            ? 'danger'
            : 'default'
        }
        title="Change which channels send messages?"
        description={
          <ul className={styles.list}>
            {(confirming ?? []).map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        }
        confirmLabel="Save configuration"
        onCancel={() => {
          setConfirming(null);
        }}
        onConfirm={async () => {
          await save();
          setConfirming(null);
        }}
        onError={() => {
          // The reason is shown in the form, with the fields it concerns.
          setConfirming(null);
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

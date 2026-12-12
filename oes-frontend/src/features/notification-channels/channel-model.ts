import { normalizeApiError } from '@/services/api/api-error';
import {
  type ChannelSettings,
  type ChannelSettingsInput,
  type DltStatus,
  type WebhookHealth,
} from '@/types/messaging';
import { type Tone } from '@/types/ui';

/**
 * The channel configuration form. It holds only what the backend lets an administrator manage:
 * two switches, the SMS sender ID and the DLT entity ID. Provider credentials are deployment
 * secrets; they are not part of any response, any request or this form.
 */

export interface ChannelValues {
  smsEnabled: boolean;
  senderId: string;
  dltEntityId: string;
  whatsappEnabled: boolean;
}

export type ChannelField = 'senderId' | 'dltEntityId' | 'whatsappEnabled' | 'smsEnabled';
export type ChannelErrors = Partial<Record<ChannelField, string>>;

export const SENDER_ID_PATTERN = /^[A-Za-z0-9]{3,11}$/;
export const DLT_ENTITY_ID_PATTERN = /^[0-9]{6,25}$/;

export const DLT_LABEL: Readonly<Record<DltStatus, { label: string; tone: Tone; text: string }>> = {
  NOT_REQUIRED: {
    label: 'Not required',
    tone: 'neutral',
    text: 'This deployment does not require DLT registration.',
  },
  CONFIGURED: {
    label: 'Configured',
    tone: 'success',
    text: 'A sender ID and a DLT entity ID are set.',
  },
  INCOMPLETE: {
    label: 'Incomplete',
    tone: 'warning',
    text: 'SMS needs a sender ID and a DLT entity ID before it can be enabled.',
  },
};

export const WEBHOOK_LABEL: Readonly<
  Record<WebhookHealth, { label: string; tone: Tone; text: string }>
> = {
  NOT_CONFIGURED: {
    label: 'Not configured',
    tone: 'warning',
    text: 'Delivery callbacks are not set up for this deployment, so messages stay at "Sent".',
  },
  WAITING: {
    label: 'Waiting for the first callback',
    tone: 'info',
    text: 'Callbacks are set up, but the provider has not reported a delivery yet.',
  },
  HEALTHY: {
    label: 'Healthy',
    tone: 'success',
    text: 'The provider reported a delivery within the last 24 hours.',
  },
  STALE: {
    label: 'No recent callback',
    tone: 'warning',
    text: 'The provider has not reported a delivery for more than 24 hours.',
  },
};

export function valuesFrom(settings: ChannelSettings): ChannelValues {
  return {
    smsEnabled: settings.sms.enabled,
    senderId: settings.sms.senderId ?? '',
    dltEntityId: settings.sms.dltEntityId ?? '',
    whatsappEnabled: settings.whatsapp.enabled,
  };
}

export function isDirty(values: ChannelValues, settings: ChannelSettings): boolean {
  const saved = valuesFrom(settings);
  return (
    values.smsEnabled !== saved.smsEnabled ||
    values.whatsappEnabled !== saved.whatsappEnabled ||
    values.senderId.trim() !== saved.senderId ||
    values.dltEntityId.trim() !== saved.dltEntityId
  );
}

/** Usability checks; the backend validates the same rules and has the last word. */
export function validate(values: ChannelValues, settings: ChannelSettings): ChannelErrors {
  const errors: ChannelErrors = {};
  const senderId = values.senderId.trim();
  const dltEntityId = values.dltEntityId.trim();
  if (senderId !== '' && !SENDER_ID_PATTERN.test(senderId)) {
    errors.senderId = 'Use 3 to 11 letters or digits, without spaces.';
  }
  if (dltEntityId !== '' && !DLT_ENTITY_ID_PATTERN.test(dltEntityId)) {
    errors.dltEntityId = 'Use 6 to 25 digits.';
  }
  if (values.smsEnabled && settings.sms.dltRequired) {
    if (senderId === '') errors.senderId = 'Enter the sender ID to enable SMS.';
    if (dltEntityId === '') errors.dltEntityId = 'Enter the DLT entity ID to enable SMS.';
  }
  if (values.whatsappEnabled && !settings.whatsapp.available) {
    errors.whatsappEnabled = 'WhatsApp is not available in this deployment.';
  }
  return errors;
}

export function toInput(values: ChannelValues): ChannelSettingsInput {
  return {
    sms: {
      enabled: values.smsEnabled,
      senderId: values.senderId.trim() === '' ? null : values.senderId.trim(),
      dltEntityId: values.dltEntityId.trim() === '' ? null : values.dltEntityId.trim(),
    },
    whatsapp: { enabled: values.whatsappEnabled },
  };
}

/** What switching channels on or off means, for the confirmation; empty when no switch changed. */
export function switchChanges(values: ChannelValues, settings: ChannelSettings): string[] {
  const changes: string[] = [];
  if (values.smsEnabled !== settings.sms.enabled) {
    changes.push(
      values.smsEnabled
        ? 'SMS is switched on: events with an active SMS template start sending SMS messages.'
        : 'SMS is switched off: no new SMS is queued, including one-time passwords, and queued SMS messages fail.',
    );
  }
  if (values.whatsappEnabled !== settings.whatsapp.enabled) {
    changes.push(
      values.whatsappEnabled
        ? 'WhatsApp is switched on: events with an active, approved template start sending WhatsApp messages.'
        : 'WhatsApp is switched off: no new WhatsApp message is queued, and queued ones fail.',
    );
  }
  return changes;
}

const FIELD_BY_PATH: Readonly<Record<string, ChannelField>> = {
  'body.sms.senderId': 'senderId',
  'body.sms.dltEntityId': 'dltEntityId',
  'body.sms.enabled': 'smsEnabled',
  'body.whatsapp.enabled': 'whatsappEnabled',
};

export function serverErrors(error: unknown): ChannelErrors {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CHANNEL_UNAVAILABLE') {
    return { whatsappEnabled: 'WhatsApp is not available in this deployment.' };
  }
  const errors: ChannelErrors = {};
  if (apiError.kind !== 'validation') return errors;
  for (const { field, issue } of apiError.fieldErrors) {
    const key = FIELD_BY_PATH[field];
    if (key) errors[key] = issue;
  }
  return errors;
}

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  if (apiError.code === 'CHANNEL_UNAVAILABLE') {
    return 'WhatsApp is not available in this deployment, so it cannot be enabled.';
  }
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to change the channel configuration.';
    default:
      return apiError.userMessage;
  }
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

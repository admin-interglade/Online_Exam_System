import type { ProviderErrorKind } from '../../integrations/errors.js';

/** Pure rules of SMS and WhatsApp delivery: statuses, provider events, retries, fallback. */

export const MESSAGE_CHANNELS = ['SMS', 'WHATSAPP'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const CHANNEL_LABELS: Readonly<Record<MessageChannel, string>> = {
  SMS: 'SMS',
  WHATSAPP: 'WhatsApp',
};

/**
 * READ is reported by WhatsApp only. BOUNCED does not exist for these channels (it is an email
 * status); an email fallback reports its own status.
 */
export const MESSAGE_STATUSES = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'EXPIRED',
  'REJECTED',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** Statuses that count as "delivered" and as "failed" in the metrics. */
export const DELIVERED_STATUSES = ['DELIVERED', 'READ'] as const;
export const FAILED_STATUSES = ['FAILED', 'EXPIRED', 'REJECTED'] as const;

export const PROVIDER_EVENT_TYPES = ['DELIVERED', 'READ', 'FAILED', 'REJECTED', 'EXPIRED'] as const;
export type ProviderEventType = (typeof PROVIDER_EVENT_TYPES)[number];

export const EVENT_SOURCES = ['SYSTEM', 'PROVIDER', 'ADMIN'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/**
 * The status a provider event leads to, or `null` when it does not apply now (the event is then
 * recorded but changes nothing). Callbacks arrive late and out of order: a read receipt may come
 * before the delivery receipt, but nothing follows a failure, and a message that was never
 * handed to the provider cannot be delivered.
 */
export function statusAfterProviderEvent(
  current: MessageStatus,
  type: ProviderEventType,
): MessageStatus | null {
  if (type === 'DELIVERED') return current === 'SENT' ? 'DELIVERED' : null;
  if (type === 'READ') return current === 'SENT' || current === 'DELIVERED' ? 'READ' : null;
  return current === 'SENT' ? type : null;
}

const MAX_RETRY_DELAY_SECONDS = 3600;

/** Delay before the next try: the base, doubled for every attempt already made, at most 1 hour. */
export function retryDelaySeconds(attemptsMade: number, baseSeconds: number): number {
  const exponent = Math.min(Math.max(attemptsMade - 1, 0), 20);
  return Math.min(baseSeconds * 2 ** exponent, MAX_RETRY_DELAY_SECONDS);
}

/** How long a worker holds a claimed message. After that another worker may take it. */
export const DELIVERY_LOCK_SECONDS = 300;

/** A provider event for an unknown message this recent may have overtaken our own record. */
export const PROVIDER_EVENT_RACE_WINDOW_SECONDS = 300;

/** E.164: `+`, country code, 8 to 15 digits in all. */
const E164 = /^\+[1-9]\d{7,14}$/;

export function isE164(phone: string): boolean {
  return E164.test(phone);
}

/**
 * Admin-facing failure wording by error kind. The provider's own message is never stored or
 * shown: it can carry account details.
 */
const FAILURE_MESSAGES: Readonly<Record<ProviderErrorKind, string>> = {
  timeout: 'The provider did not answer in time.',
  network: 'The provider could not be reached.',
  rate_limited: 'The provider is limiting requests.',
  unauthorized: 'The provider rejected the platform credentials.',
  bad_request: 'The provider rejected the message.',
  not_found: 'The provider did not recognise the request.',
  conflict: 'The provider reported a conflict.',
  upstream: 'The provider reported an internal error.',
  invalid_response: 'The provider sent an answer that could not be read.',
  not_configured: 'No provider is configured for this channel.',
};

export function failureMessage(kind: ProviderErrorKind): string {
  return FAILURE_MESSAGES[kind];
}

export interface Failure {
  readonly code: string;
  readonly message: string;
}

export const FAILURES = {
  unexpected: {
    code: 'unexpected',
    message: 'The message could not be sent because of an unexpected error.',
  },
  templateGone: {
    code: 'template_unavailable',
    message: 'The template this message was created with no longer exists.',
  },
  templateNotApproved: {
    code: 'template_not_approved',
    message: 'The WhatsApp template is no longer approved by the provider.',
  },
  attemptsExhausted: {
    code: 'attempts_exhausted',
    message: 'The message was not sent after the maximum number of attempts.',
  },
  channelDisabled: {
    code: 'channel_disabled',
    message: 'The channel was switched off before the message was sent.',
  },
  expired: {
    code: 'expired',
    message: 'The message was no longer useful by the time it could be sent.',
  },
} as const satisfies Record<string, Failure>;

// --- email fallback -----------------------------------------------------------------------------

export const FALLBACK_STATES = ['NOT_REQUIRED', 'REQUESTED', 'UNAVAILABLE'] as const;
export type FallbackState = (typeof FALLBACK_STATES)[number];

/** What an administrator sees about the email fallback of a message. */
export const FALLBACK_STATUSES = ['NOT_REQUIRED', 'QUEUED', 'SENT', 'FAILED'] as const;
export type FallbackStatus = (typeof FALLBACK_STATUSES)[number];

/**
 * The fallback as one status: not required, or what became of the email. An email that could not
 * even be queued (no address, no active template, opted out) counts as failed.
 */
export function fallbackStatus(state: FallbackState, emailStatus: string | null): FallbackStatus {
  if (state === 'NOT_REQUIRED') return 'NOT_REQUIRED';
  if (state === 'UNAVAILABLE' || emailStatus === null) return 'FAILED';
  if (emailStatus === 'QUEUED' || emailStatus === 'PROCESSING') return 'QUEUED';
  if (emailStatus === 'SENT' || emailStatus === 'DELIVERED') return 'SENT';
  return 'FAILED';
}

// --- metrics ------------------------------------------------------------------------------------

/** A share of the messages that left the queue, as a percentage with one decimal; null for none. */
export function rate(part: number, attempted: number): number | null {
  return attempted <= 0 ? null : Math.round((part / attempted) * 1000) / 10;
}

export const SUMMARY_DEFAULT_DAYS = 30;
export const SUMMARY_MAX_DAYS = 366;

// --- preferences --------------------------------------------------------------------------------

export interface Preferences {
  readonly sms: boolean;
  readonly whatsapp: boolean;
  readonly email: boolean;
  readonly promotional: boolean;
}

/** What applies until a student saves their own choice. */
export const DEFAULT_PREFERENCES: Preferences = {
  sms: true,
  whatsapp: true,
  email: true,
  promotional: false,
};

/**
 * Whether an event may be sent to a user on a channel. Mandatory events always may; promotional
 * events need the promotional opt-in as well as the channel.
 */
export function allowedByPreferences(
  event: { readonly mandatory: boolean; readonly promotional: boolean },
  channel: 'sms' | 'whatsapp' | 'email',
  preferences: Preferences,
): boolean {
  if (event.mandatory) return true;
  if (event.promotional && !preferences.promotional) return false;
  return preferences[channel];
}

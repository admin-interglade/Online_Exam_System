import type { ProviderErrorKind } from '../../integrations/errors.js';

/** Pure rules of email delivery: statuses, provider events, retries and failure wording. */

export const DELIVERY_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'SENT',
  'DELIVERED',
  'BOUNCED',
  'FAILED',
  'CANCELLED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** What a provider callback can report, in this API's own vocabulary. */
export const PROVIDER_EVENT_TYPES = ['DELIVERED', 'BOUNCED', 'FAILED'] as const;
export type ProviderEventType = (typeof PROVIDER_EVENT_TYPES)[number];

export const EVENT_SOURCES = ['SYSTEM', 'PROVIDER', 'ADMIN'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/**
 * The status a provider event leads to, or `null` when it does not apply to the current status
 * (the event is then recorded but changes nothing). Callbacks can arrive late or out of order:
 * a bounce may follow a delivery, but nothing follows a bounce, a failure or a cancellation, and
 * an email that was never handed to the provider cannot be delivered.
 */
export function statusAfterProviderEvent(
  current: DeliveryStatus,
  type: ProviderEventType,
): DeliveryStatus | null {
  if (type === 'DELIVERED') return current === 'SENT' ? 'DELIVERED' : null;
  if (type === 'BOUNCED') return current === 'SENT' || current === 'DELIVERED' ? 'BOUNCED' : null;
  return current === 'SENT' ? 'FAILED' : null;
}

const MAX_RETRY_DELAY_SECONDS = 3600;

/** Delay before the next try: the base, doubled for every attempt already made, at most 1 hour. */
export function retryDelaySeconds(attemptsMade: number, baseSeconds: number): number {
  const exponent = Math.min(Math.max(attemptsMade - 1, 0), 20);
  return Math.min(baseSeconds * 2 ** exponent, MAX_RETRY_DELAY_SECONDS);
}

/** A job held longer than this is taken to have died and is claimed again. */
export const DELIVERY_LOCK_TIMEOUT_SECONDS = 300;

/** A provider event for an unknown message this recent may have overtaken our own record. */
export const PROVIDER_EVENT_RACE_WINDOW_SECONDS = 300;

/**
 * Admin-facing failure wording by error kind. The provider's own message is never stored or
 * shown: it can carry account details.
 */
const FAILURE_MESSAGES: Readonly<Record<ProviderErrorKind, string>> = {
  timeout: 'The email provider did not answer in time.',
  network: 'The email provider could not be reached.',
  rate_limited: 'The email provider is limiting requests.',
  unauthorized: 'The email provider rejected the platform credentials.',
  bad_request: 'The email provider rejected the message.',
  not_found: 'The email provider did not recognise the request.',
  conflict: 'The email provider reported a conflict.',
  upstream: 'The email provider reported an internal error.',
  invalid_response: 'The email provider sent an answer that could not be read.',
  not_configured: 'No email provider is configured.',
};

export function failureMessage(kind: ProviderErrorKind): string {
  return FAILURE_MESSAGES[kind];
}

export const UNEXPECTED_FAILURE = {
  code: 'unexpected',
  message: 'The email could not be sent because of an unexpected error.',
} as const;

export const TEMPLATE_GONE_FAILURE = {
  code: 'template_unavailable',
  message: 'The template version this email was created with no longer exists.',
} as const;

export const ATTEMPTS_EXHAUSTED_FAILURE = {
  code: 'attempts_exhausted',
  message: 'The email was not sent after the maximum number of attempts.',
} as const;

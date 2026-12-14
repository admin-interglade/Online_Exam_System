import {
  EMAIL_EVENTS,
  type EmailEventType,
  type PlaceholderDefinition,
} from '../email-templates/index.js';

/**
 * The events an SMS or WhatsApp message can be sent for, and the placeholders each supplies.
 * Events that also exist for email reuse the email placeholders, so one set of values serves
 * every channel and an email fallback can be created from a failed SMS.
 *
 * - `mandatory`: a student cannot opt out (one-time passwords, security alerts).
 * - `sensitive`: the values are secret (an OTP). They are deleted once the message leaves the
 *   queue, never shown anywhere, and never sent by another channel.
 * - `promotional`: sent only to students who opted in to promotional messages.
 * - `emailFallback`: when the message finally fails, the same event is queued as an email.
 * - `ttlSeconds`: the message is useless after this long and is EXPIRED instead of sent late.
 */
export interface MessageEventDefinition {
  readonly label: string;
  readonly description: string;
  readonly placeholders: readonly PlaceholderDefinition[];
  readonly mandatory: boolean;
  readonly sensitive: boolean;
  readonly promotional: boolean;
  readonly emailFallback: boolean;
  readonly ttlSeconds?: number;
}

const general = { mandatory: false, sensitive: false, promotional: false } as const;

/** An email event as a message event with email fallback. */
const shared = (code: EmailEventType): MessageEventDefinition => ({
  label: EMAIL_EVENTS[code].label,
  description: EMAIL_EVENTS[code].description,
  placeholders: EMAIL_EVENTS[code].placeholders,
  ...general,
  emailFallback: true,
});

/** An optional engagement email event as a promotional message event (never mandatory). */
const engagement = (code: EmailEventType): MessageEventDefinition => ({
  label: EMAIL_EVENTS[code].label,
  description: EMAIL_EVENTS[code].description,
  placeholders: EMAIL_EVENTS[code].placeholders,
  mandatory: false,
  sensitive: false,
  promotional: true,
  emailFallback: false,
});

export const MESSAGE_EVENTS = {
  OTP_VERIFICATION: {
    label: 'One-time password',
    description: 'Sent to verify a mobile number or confirm a sign-in or password reset.',
    placeholders: [
      { name: 'otp', description: 'The one-time password', required: true, sample: '123456' },
      {
        name: 'validityMinutes',
        description: 'How many minutes the password is valid',
        required: false,
        sample: '10',
      },
    ],
    mandatory: true,
    sensitive: true,
    promotional: false,
    emailFallback: false,
    ttlSeconds: 600,
  },
  SECURITY_ALERT: {
    label: 'Security alert',
    description: 'Sent when something security-related happens on the account.',
    placeholders: [
      {
        name: 'alertMessage',
        description: 'What happened, in one sentence',
        required: true,
        sample: 'Your password was changed.',
      },
    ],
    mandatory: true,
    sensitive: false,
    promotional: false,
    emailFallback: false,
  },
  REGISTRATION_CONFIRMATION: shared('REGISTRATION_CONFIRMATION'),
  PAYMENT_SUCCESS: shared('PAYMENT_SUCCESS'),
  PAYMENT_FAILED: shared('PAYMENT_FAILED'),
  EXAM_SCHEDULE: shared('EXAM_SCHEDULE'),
  EXAM_REMINDER: shared('EXAM_REMINDER'),
  EXAM_RESULT: shared('EXAM_RESULT'),
  // A broadcast chooses its own channels, so a failed SMS is not repeated as an email.
  BROADCAST_ANNOUNCEMENT: { ...shared('BROADCAST_ANNOUNCEMENT'), emailFallback: false },
  // Optional engagement messages (docs/engagement-campaigns-api.md): promotional, no email fallback.
  ENGAGEMENT_NEW_MATERIAL: engagement('ENGAGEMENT_NEW_MATERIAL'),
  ENGAGEMENT_PRACTICE_REMINDER: engagement('ENGAGEMENT_PRACTICE_REMINDER'),
  ENGAGEMENT_NO_ACTIVITY: engagement('ENGAGEMENT_NO_ACTIVITY'),
  ENGAGEMENT_REATTEMPT_UPCOMING: engagement('ENGAGEMENT_REATTEMPT_UPCOMING'),
  ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN: engagement('ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN'),
  PROMOTIONAL_MESSAGE: {
    label: 'Promotional message',
    description: 'Offers and other optional messages. Sent only to students who opted in.',
    placeholders: [
      {
        name: 'message',
        description: 'The promotional text',
        required: true,
        sample: 'Registrations for the next exam cycle are open.',
      },
    ],
    mandatory: false,
    sensitive: false,
    promotional: true,
    emailFallback: false,
  },
} as const satisfies Record<string, MessageEventDefinition>;

export type MessageEventType = keyof typeof MESSAGE_EVENTS;

export const MESSAGE_EVENT_TYPES = Object.keys(MESSAGE_EVENTS) as [
  MessageEventType,
  ...MessageEventType[],
];

export function isMessageEventType(value: string): value is MessageEventType {
  return Object.hasOwn(MESSAGE_EVENTS, value);
}

export function messageEvent(eventType: MessageEventType): MessageEventDefinition {
  return MESSAGE_EVENTS[eventType];
}

export function messagePlaceholders(eventType: MessageEventType): readonly PlaceholderDefinition[] {
  return MESSAGE_EVENTS[eventType].placeholders;
}

/** A label for any stored event type, including one removed from the catalog since. */
export function messageEventLabel(eventType: string): string {
  return isMessageEventType(eventType) ? MESSAGE_EVENTS[eventType].label : eventType;
}

export function messageSampleData(eventType: MessageEventType): Record<string, string> {
  return Object.fromEntries(
    messagePlaceholders(eventType).map((placeholder) => [placeholder.name, placeholder.sample]),
  );
}

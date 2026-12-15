import {
  emailCode,
  emailNote,
  emailParagraph,
} from '../../integrations/email/email-layout.js';
import type { Integrations } from '../../integrations/index.js';

import type { ContactType } from './auth.tables.js';

export interface OtpNotification {
  readonly type: ContactType;
  /** Trusted destination from the user record: an email address or a mobile number. */
  readonly destination: string;
  readonly code: string;
  readonly ttlSeconds: number;
  /** Unique per send, so a provider-side retry never duplicates and a resend is never deduped. */
  readonly idempotencyKey: string;
}

/**
 * sendOtpNotification (OES-34 §2.5): delivers a code through the configured email or SMS
 * provider port. Credentials live in the adapters (config/secret store). Provider failures
 * propagate as errors so the caller never reports an undelivered code as sent. Nothing here
 * logs the code or the full destination.
 */
export async function sendOtpNotification(
  integrations: Pick<Integrations, 'email' | 'sms'>,
  notification: OtpNotification,
): Promise<void> {
  const minutes = Math.round(notification.ttlSeconds / 60);
  const validity = `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;

  if (notification.type === 'email') {
    await integrations.email.send({
      to: [notification.destination],
      subject: 'Your verification code',
      text: [
        `Your verification code is ${notification.code}.`,
        `It is valid for ${validity} and can be used once.`,
        'If you did not register, you can ignore this email.',
      ].join('\n\n'),
      html: [
        emailParagraph('Use this code to verify your email address:'),
        emailCode(notification.code),
        emailParagraph(`The code is valid for ${validity} and can be used once. Never share it with anyone.`),
        emailNote('If you did not register, you can ignore this email.'),
      ].join('\n'),
      template: 'contact-verification-otp',
      idempotencyKey: notification.idempotencyKey,
    });
    return;
  }

  await integrations.sms.send({
    to: notification.destination,
    body: `${notification.code} is your verification code. Valid for ${validity}. Do not share it.`,
    idempotencyKey: notification.idempotencyKey,
  });
}

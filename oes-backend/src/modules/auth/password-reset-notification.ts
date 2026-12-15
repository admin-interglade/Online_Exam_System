import {
  emailButton,
  emailNote,
  emailParagraph,
} from '../../integrations/email/email-layout.js';
import type { Integrations } from '../../integrations/index.js';

export type PasswordResetNotification =
  | {
      readonly method: 'email';
      readonly destination: string;
      /** Full link including the single-use token. Never logged. */
      readonly link: string;
      readonly ttlMinutes: number;
      readonly idempotencyKey: string;
    }
  | {
      readonly method: 'mobile';
      readonly destination: string;
      readonly code: string;
      readonly ttlSeconds: number;
      readonly idempotencyKey: string;
    };

const plural = (count: number, unit: string) => `${String(count)} ${unit}${count === 1 ? '' : 's'}`;

/**
 * Delivers a reset link (email) or code (SMS) through the configured provider port. Provider
 * errors propagate. Nothing here logs the link, the code or the full destination.
 */
export async function sendPasswordResetNotification(
  integrations: Pick<Integrations, 'email' | 'sms'>,
  notification: PasswordResetNotification,
): Promise<void> {
  if (notification.method === 'email') {
    await integrations.email.send({
      to: [notification.destination],
      subject: 'Reset your password',
      text: [
        'We received a request to reset the password for your Online Examination System account.',
        `Open this link to choose a new password. It works once and expires in ${plural(notification.ttlMinutes, 'minute')}:`,
        notification.link,
        'If you did not ask to reset your password, ignore this email. Your password stays the same.',
      ].join('\n\n'),
      html: [
        emailParagraph(
          'We received a request to reset the password for your account. Click the button below to choose a new password.',
        ),
        emailButton(notification.link, 'Reset password'),
        emailParagraph(
          `This link works once and expires in ${plural(notification.ttlMinutes, 'minute')}.`,
        ),
        emailNote(
          'If you did not ask to reset your password, ignore this email. Your password stays the same.',
        ),
      ].join('\n'),
      template: 'password-reset-link',
      idempotencyKey: notification.idempotencyKey,
    });
    return;
  }

  const minutes = Math.max(1, Math.round(notification.ttlSeconds / 60));
  await integrations.sms.send({
    to: notification.destination,
    body: `${notification.code} is your password reset code. Valid for ${plural(minutes, 'minute')}. Do not share it with anyone.`,
    idempotencyKey: notification.idempotencyKey,
  });
}

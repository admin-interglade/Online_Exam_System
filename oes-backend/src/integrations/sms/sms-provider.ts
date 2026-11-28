import type { Logger } from 'pino';

import { maskPhone } from '../../common/security/redaction.js';
import type { SendReceipt } from '../email/email-provider.js';

/**
 * SMS delivery, including OTP messages. OTP *generation and verification* belong to the
 * identity module, which must hash stored OTPs, expire them within minutes, limit attempts,
 * and rate-limit sends per user and per number. The provider only delivers text.
 */
export interface SmsMessage {
  /** E.164, e.g. `+919876543210`. */
  readonly to: string;
  readonly body: string;
  readonly idempotencyKey: string;
}

export interface SmsProvider {
  send(message: SmsMessage): Promise<SendReceipt>;
}

export class MockSmsProvider implements SmsProvider {
  readonly outbox: SmsMessage[] = [];

  constructor(private readonly logger: Logger) {}

  send(message: SmsMessage): Promise<SendReceipt> {
    this.outbox.push(message);
    // The body is never logged: it may contain an OTP.
    this.logger.info(
      { provider: 'sms', mock: true, to: maskPhone(message.to) },
      'mock sms recorded (not sent)',
    );
    return Promise.resolve({
      providerMessageId: `mock-sms-${String(this.outbox.length)}`,
      acceptedAt: new Date(),
    });
  }
}

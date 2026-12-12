import type { Logger } from 'pino';

import { maskEmail } from '../../common/security/redaction.js';

export interface EmailMessage {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  /** Logical template name for analytics/support, e.g. `password-reset`. */
  readonly template?: string;
  /** De-duplicates retries of the same logical message. */
  readonly idempotencyKey: string;
}

export interface SendReceipt {
  readonly providerMessageId: string;
  readonly acceptedAt: Date;
}

export interface EmailProvider {
  /** Short provider code recorded with each delivery, e.g. `mock` or `ses`. */
  readonly name?: string;
  send(message: EmailMessage): Promise<SendReceipt>;
}

/** Records messages in memory instead of sending. Safe for local, test and staging. */
export class MockEmailProvider implements EmailProvider {
  readonly name = 'mock';
  readonly outbox: EmailMessage[] = [];
  private readonly sentKeys = new Map<string, SendReceipt>();

  constructor(private readonly logger: Logger) {}

  send(message: EmailMessage): Promise<SendReceipt> {
    const existing = this.sentKeys.get(message.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    const receipt = {
      providerMessageId: `mock-email-${String(this.outbox.length + 1)}`,
      acceptedAt: new Date(),
    };
    this.outbox.push(message);
    this.sentKeys.set(message.idempotencyKey, receipt);
    this.logger.info(
      { provider: 'email', mock: true, to: message.to.map(maskEmail), template: message.template },
      'mock email recorded (not sent)',
    );
    return Promise.resolve(receipt);
  }
}

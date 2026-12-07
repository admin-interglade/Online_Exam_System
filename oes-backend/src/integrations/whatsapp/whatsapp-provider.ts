import type { Logger } from 'pino';

import { maskPhone } from '../../common/security/redaction.js';
import type { SendReceipt } from '../email/email-provider.js';

/**
 * WhatsApp Business messaging. Business-initiated messages must use a template the provider has
 * approved, so a send names the template and supplies its variables in order; free text is not
 * possible. The provider is the authority on which templates exist and whether they are approved.
 */
export const WHATSAPP_APPROVAL_STATUSES = ['APPROVED', 'PENDING', 'REJECTED', 'PAUSED'] as const;
export type WhatsAppApprovalStatus = (typeof WHATSAPP_APPROVAL_STATUSES)[number];

export interface WhatsAppTemplateInfo {
  /** The provider's template name, e.g. `exam_result_v2`. */
  readonly name: string;
  readonly language: string;
  /** Template body with `{{1}}`, `{{2}}` … where variables go. */
  readonly body: string;
  readonly variableCount: number;
  readonly approvalStatus: WhatsAppApprovalStatus;
}

export interface WhatsAppMessage {
  /** E.164, e.g. `+919876543210`. */
  readonly to: string;
  readonly templateName: string;
  readonly language: string;
  /** Values for `{{1}}`, `{{2}}` … in order. */
  readonly variables: readonly string[];
  readonly idempotencyKey: string;
}

export interface WhatsAppProvider {
  readonly name?: string;
  send(message: WhatsAppMessage): Promise<SendReceipt>;
  /** Every template of the business account with its current approval status. */
  listTemplates(): Promise<WhatsAppTemplateInfo[]>;
}

/** Records messages in memory instead of sending, and serves a fixed list of templates. */
export class MockWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'mock';
  readonly outbox: WhatsAppMessage[] = [];
  templates: WhatsAppTemplateInfo[] = [
    {
      name: 'exam_result_ready',
      language: 'en',
      body: 'Hello {{1}}, your {{2}} result is available: {{3}}',
      variableCount: 3,
      approvalStatus: 'APPROVED',
    },
    {
      name: 'payment_received',
      language: 'en',
      body: 'Hello {{1}}, we received your payment of {{2}}. Reference: {{3}}',
      variableCount: 3,
      approvalStatus: 'APPROVED',
    },
    {
      name: 'exam_reminder',
      language: 'en',
      body: 'Reminder: {{1}}, your {{2}} is on {{3}}.',
      variableCount: 3,
      approvalStatus: 'PENDING',
    },
  ];
  private readonly sentKeys = new Map<string, SendReceipt>();

  constructor(private readonly logger: Logger) {}

  send(message: WhatsAppMessage): Promise<SendReceipt> {
    const existing = this.sentKeys.get(message.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    this.outbox.push(message);
    // Variables are never logged: they may hold personal data.
    this.logger.info(
      {
        provider: 'whatsapp',
        mock: true,
        to: maskPhone(message.to),
        template: message.templateName,
      },
      'mock whatsapp message recorded (not sent)',
    );
    const receipt = {
      providerMessageId: `mock-wa-${String(this.outbox.length)}`,
      acceptedAt: new Date(),
    };
    this.sentKeys.set(message.idempotencyKey, receipt);
    return Promise.resolve(receipt);
  }

  listTemplates(): Promise<WhatsAppTemplateInfo[]> {
    return Promise.resolve(this.templates.map((template) => ({ ...template })));
  }
}

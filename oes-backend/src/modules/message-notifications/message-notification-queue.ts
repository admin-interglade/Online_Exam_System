import type { DbExecutor } from '../../database/transaction.js';
import { DEFAULT_EMAIL_LANGUAGE } from '../email-templates/index.js';
import {
  MESSAGE_EVENTS,
  type MessageEventType,
  messagePlaceholders,
  SmsTemplatesRepository,
} from '../sms-templates/index.js';

import { MessageNotificationsRepository } from './message-notifications.repository.js';
import {
  allowedByPreferences,
  isE164,
  type MessageChannel,
} from './message-notifications.rules.js';
import { NotificationSettingsRepository } from './notification-settings.repository.js';

export interface EnqueueMessageInput {
  readonly organizationId: string;
  readonly channel: MessageChannel;
  readonly eventType: MessageEventType;
  /** The recipient's language; falls back to the default language's template. */
  readonly language?: string;
  readonly recipient: {
    /** Set for a user of the platform: their preferences apply and they see it in their history. */
    readonly userId?: string | null;
    /** E.164, e.g. `+919876543210`. */
    readonly phone: string;
    readonly name?: string | null;
  };
  /** Values for the event's placeholders. Unknown keys are dropped. */
  readonly data: Readonly<Record<string, string | number | boolean | null | undefined>>;
  /** What the message is about, shown to the recipient in their history. Never a secret. */
  readonly description?: string;
  /** The business record the message is about. */
  readonly reference?: { readonly module: string; readonly id: string };
  /** One key per business event and channel, so a repeated event queues one message. */
  readonly idempotencyKey: string;
  readonly maxAttempts: number;
  readonly now?: Date;
}

export type EnqueueMessageResult =
  | { readonly queued: true; readonly notificationId: string; readonly duplicate: boolean }
  | {
      readonly queued: false;
      readonly reason:
        'CHANNEL_DISABLED' | 'OPTED_OUT' | 'INVALID_RECIPIENT' | 'NO_ACTIVE_TEMPLATE';
    };

/**
 * How business modules send an SMS or a WhatsApp message. `enqueue` only writes a QUEUED row; the
 * delivery job sends it. Call it with the transaction of the change that causes the message.
 *
 * Nothing is queued when the organization switched the channel off, when the recipient opted out
 * (unless the event is mandatory), when the number is not a valid E.164 number, or when no
 * usable template exists. The template is chosen here, once: the row pins it.
 */
export class MessageNotificationQueue {
  async enqueue(db: DbExecutor, input: EnqueueMessageInput): Promise<EnqueueMessageResult> {
    const event = MESSAGE_EVENTS[input.eventType];
    const settings = new NotificationSettingsRepository(db);
    const channelSettings = await settings.channelSettings(input.organizationId);
    const enabled =
      input.channel === 'SMS' ? channelSettings.smsEnabled : channelSettings.whatsappEnabled;
    if (!enabled) return { queued: false, reason: 'CHANNEL_DISABLED' };

    const phone = input.recipient.phone.trim();
    if (!isE164(phone)) return { queued: false, reason: 'INVALID_RECIPIENT' };

    if (input.recipient.userId) {
      const preferences = await settings.preferences(input.recipient.userId);
      const key = input.channel === 'SMS' ? 'sms' : 'whatsapp';
      if (!allowedByPreferences(event, key, preferences)) {
        return { queued: false, reason: 'OPTED_OUT' };
      }
    }

    const language = input.language ?? DEFAULT_EMAIL_LANGUAGE;
    const languages =
      language === DEFAULT_EMAIL_LANGUAGE ? [language] : [language, DEFAULT_EMAIL_LANGUAGE];
    let template:
      | {
          smsVersionId: string | null;
          whatsappTemplateId: string | null;
          name: string;
          version: number | null;
          language: string;
        }
      | undefined;
    for (const candidate of languages) {
      if (input.channel === 'SMS') {
        const row = await new SmsTemplatesRepository(db).findActive(
          input.organizationId,
          input.eventType,
          candidate,
        );
        if (row) {
          template = {
            smsVersionId: row.version_id,
            whatsappTemplateId: null,
            name: row.template_name,
            version: row.version,
            language: row.language,
          };
        }
      } else {
        const row = await settings.findUsableWhatsappTemplate(
          input.organizationId,
          input.eventType,
          candidate,
        );
        if (row) {
          template = {
            smsVersionId: null,
            whatsappTemplateId: row.id,
            name: row.provider_template_name,
            version: null,
            language: row.language,
          };
        }
      }
      if (template) break;
    }
    if (!template) return { queued: false, reason: 'NO_ACTIVE_TEMPLATE' };

    const payload: Record<string, string> = {};
    for (const placeholder of messagePlaceholders(input.eventType)) {
      const value = input.data[placeholder.name];
      if (value !== undefined && value !== null && String(value) !== '') {
        payload[placeholder.name] = String(value);
      } else if (placeholder.required) {
        // A programming error in the caller, not something a user can fix.
        throw new Error(
          `Message event ${input.eventType} needs a value for "${placeholder.name}".`,
        );
      }
    }

    const now = input.now ?? new Date();
    const notifications = new MessageNotificationsRepository(db);
    const row = await notifications.insert({
      organization_id: input.organizationId,
      channel: input.channel,
      recipient_user_id: input.recipient.userId ?? null,
      recipient_phone: phone,
      recipient_name: input.recipient.name?.slice(0, 200) ?? null,
      event_type: input.eventType,
      language: template.language,
      sms_template_version_id: template.smsVersionId,
      whatsapp_template_id: template.whatsappTemplateId,
      template_name: template.name,
      template_version: template.version,
      // A sensitive event never takes the caller's text: only its fixed label is stored.
      description: (event.sensitive ? event.label : (input.description ?? event.label)).slice(
        0,
        300,
      ),
      payload,
      reference_module: input.reference?.module ?? null,
      reference_id: input.reference?.id ?? null,
      idempotency_key: input.idempotencyKey,
      max_attempts: input.maxAttempts,
      expires_at:
        'ttlSeconds' in event && event.ttlSeconds !== undefined
          ? new Date(now.getTime() + event.ttlSeconds * 1000)
          : null,
      created_at: now,
      queued_at: now,
      next_attempt_at: now,
    });
    if (!row) {
      const existing = await notifications.findByIdempotencyKey(
        input.organizationId,
        input.idempotencyKey,
      );
      if (!existing) throw new Error('Message notification could not be queued.');
      return { queued: true, notificationId: existing.id, duplicate: true };
    }
    await notifications.insertEvent({
      notificationId: row.id,
      from: null,
      to: 'QUEUED',
      source: 'SYSTEM',
      detail:
        template.version === null
          ? `Queued with template ${template.name}`
          : `Queued with template version ${String(template.version)}`,
      occurredAt: now,
    });
    return { queued: true, notificationId: row.id, duplicate: false };
  }

  /**
   * Ends the messages of one business record that are still waiting (for example when the student
   * is no longer eligible for the campaign). Messages already being sent or sent are left alone.
   * Returns how many.
   */
  async cancelQueued(
    db: DbExecutor,
    input: {
      organizationId: string;
      reference: { module: string; id: string };
      reason?: string;
      now?: Date;
    },
  ): Promise<number> {
    const now = input.now ?? new Date();
    const notifications = new MessageNotificationsRepository(db);
    const ids = await notifications.cancelQueued(
      input.organizationId,
      input.reference.module,
      input.reference.id,
      now,
    );
    for (const id of ids) {
      await notifications.insertEvent({
        notificationId: id,
        from: 'QUEUED',
        to: 'EXPIRED',
        source: 'SYSTEM',
        detail: input.reason ?? 'Cancelled before sending',
        occurredAt: now,
      });
    }
    return ids.length;
  }
}

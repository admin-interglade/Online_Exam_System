import type { DbExecutor } from '../../database/transaction.js';
import {
  DEFAULT_EMAIL_LANGUAGE,
  type EmailEventType,
  EmailTemplatesRepository,
  placeholdersFor,
  renderEmail,
} from '../email-templates/index.js';
// The preferences table is declared by the messaging module (type only: no runtime cycle).
import type {} from '../message-notifications/message-notifications.tables.js';

import { EmailNotificationsRepository } from './email-notifications.repository.js';

export interface EnqueueEmailInput {
  readonly organizationId: string;
  readonly eventType: EmailEventType;
  /** The recipient's language; falls back to the default language's template. */
  readonly language?: string;
  readonly recipient: {
    /** Set for a user of the platform, so the email shows in their own history. */
    readonly userId?: string | null;
    readonly email: string;
    readonly name?: string | null;
  };
  /** Values for the event's placeholders. Unknown keys are dropped. */
  readonly data: Readonly<Record<string, string | number | boolean | null | undefined>>;
  /** The business record the email is about, e.g. `results` + the result id. */
  readonly reference?: { readonly module: string; readonly id: string };
  /** One key per business event, so a repeated event queues one email. */
  readonly idempotencyKey: string;
  readonly now?: Date;
}

export type EnqueueEmailResult =
  | { readonly queued: true; readonly notificationId: string; readonly duplicate: boolean }
  | { readonly queued: false; readonly reason: 'NO_ACTIVE_TEMPLATE' | 'OPTED_OUT' };

/**
 * Emails about an account or a payment are always sent. Every other event respects the
 * recipient's email preference (`notification_preferences.email`).
 */
const ALWAYS_SENT: ReadonlySet<string> = new Set([
  'REGISTRATION_CONFIRMATION',
  'PAYMENT_SUCCESS',
  'PAYMENT_FAILED',
]);

/**
 * How business modules send a templated email. `enqueue` only writes a QUEUED row; the delivery
 * job sends it. Call it with the transaction of the change that causes the email, so both commit
 * or roll back together.
 *
 * The active template version is chosen here, once: the row pins it, and later edits,
 * activations or deactivations never change an email that is already queued.
 */
export class EmailNotificationQueue {
  async enqueue(db: DbExecutor, input: EnqueueEmailInput): Promise<EnqueueEmailResult> {
    if (input.recipient.userId && !ALWAYS_SENT.has(input.eventType)) {
      const preference = await db
        .selectFrom('notification_preferences')
        .select('email')
        .where('user_id', '=', input.recipient.userId)
        .executeTakeFirst();
      if (preference && !preference.email) return { queued: false, reason: 'OPTED_OUT' };
    }
    const templates = new EmailTemplatesRepository(db);
    const language = input.language ?? DEFAULT_EMAIL_LANGUAGE;
    const template =
      (await templates.findActive(input.organizationId, input.eventType, language)) ??
      (language === DEFAULT_EMAIL_LANGUAGE
        ? undefined
        : await templates.findActive(
            input.organizationId,
            input.eventType,
            DEFAULT_EMAIL_LANGUAGE,
          ));
    if (!template) return { queued: false, reason: 'NO_ACTIVE_TEMPLATE' };

    const payload: Record<string, string> = {};
    for (const placeholder of placeholdersFor(input.eventType)) {
      const value = input.data[placeholder.name];
      if (value !== undefined && value !== null && String(value) !== '') {
        payload[placeholder.name] = String(value);
      } else if (placeholder.required) {
        // A programming error in the caller, not something a user can fix.
        throw new Error(`Email event ${input.eventType} needs a value for "${placeholder.name}".`);
      }
    }

    const now = input.now ?? new Date();
    const notifications = new EmailNotificationsRepository(db);
    const rendered = renderEmail(
      { subject: template.subject, htmlBody: '', textBody: '' },
      payload,
    );
    const row = await notifications.insert({
      organization_id: input.organizationId,
      recipient_user_id: input.recipient.userId ?? null,
      recipient_email: input.recipient.email.trim().toLowerCase(),
      recipient_name: input.recipient.name?.slice(0, 200) ?? null,
      event_type: input.eventType,
      language: template.language,
      template_id: template.template_id,
      template_version_id: template.version_id,
      template_name: template.template_name,
      template_version: template.version,
      subject: rendered.subject.slice(0, 500),
      payload,
      reference_module: input.reference?.module ?? null,
      reference_id: input.reference?.id ?? null,
      idempotency_key: input.idempotencyKey,
      created_at: now,
      queued_at: now,
      next_attempt_at: now,
    });
    if (!row) {
      const existing = await notifications.findByIdempotencyKey(
        input.organizationId,
        input.idempotencyKey,
      );
      if (!existing) throw new Error('Email notification could not be queued.');
      return { queued: true, notificationId: existing.id, duplicate: true };
    }
    await notifications.insertEvent({
      notificationId: row.id,
      from: null,
      to: 'QUEUED',
      source: 'SYSTEM',
      detail: `Queued with template version ${String(template.version)}`,
      occurredAt: now,
    });
    return { queued: true, notificationId: row.id, duplicate: false };
  }

  /**
   * Cancels the emails of one business record that are still waiting (for example when an exam
   * is cancelled). Emails already being sent or sent are left alone. Returns how many.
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
    const notifications = new EmailNotificationsRepository(db);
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
        to: 'CANCELLED',
        source: 'SYSTEM',
        detail: input.reason ?? 'Cancelled before sending',
        occurredAt: now,
      });
    }
    return ids.length;
  }
}

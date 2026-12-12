import type { Generated, Insertable, Selectable } from 'kysely';

import type { DeliveryStatus, EventSource } from './email-notifications.rules.js';

/** Tables owned by email notifications (migration 202612070001). */
export interface EmailNotificationsTable {
  id: Generated<string>;
  organization_id: string;
  /** Human-readable id, e.g. `EN-1001`. */
  reference: Generated<string>;
  recipient_user_id: string | null;
  recipient_email: string;
  recipient_name: string | null;
  event_type: string;
  language: string;
  template_id: string;
  /** The version chosen when the email was queued. Never changes. */
  template_version_id: string;
  template_name: string;
  template_version: number;
  subject: string;
  /** Placeholder values. May hold personal data: never returned by an API. */
  payload: Record<string, string>;
  status: Generated<DeliveryStatus>;
  provider: string | null;
  provider_message_id: string | null;
  reference_module: string | null;
  reference_id: string | null;
  idempotency_key: string;
  attempts: Generated<number>;
  retry_count: Generated<number>;
  next_attempt_at: Generated<Date>;
  locked_at: Date | null;
  failure_code: string | null;
  failure_reason: string | null;
  queued_at: Generated<Date>;
  sent_at: Date | null;
  delivered_at: Date | null;
  bounced_at: Date | null;
  failed_at: Date | null;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EmailDeliveryAttemptsTable {
  id: Generated<string>;
  notification_id: string;
  attempt_number: number;
  outcome: 'SENT' | 'FAILED';
  provider: string | null;
  provider_message_id: string | null;
  error_code: string | null;
  error_message: string | null;
  started_at: Date;
  finished_at: Date;
}

export interface EmailNotificationEventsTable {
  id: Generated<string>;
  notification_id: string;
  from_status: DeliveryStatus | null;
  to_status: DeliveryStatus;
  source: EventSource;
  detail: string | null;
  provider: string | null;
  provider_event_id: string | null;
  occurred_at: Date;
  created_at: Generated<Date>;
}

export type EmailNotificationRow = Selectable<EmailNotificationsTable>;
export type NewEmailNotificationRow = Insertable<EmailNotificationsTable>;
export type EmailDeliveryAttemptRow = Selectable<EmailDeliveryAttemptsTable>;
export type EmailNotificationEventRow = Selectable<EmailNotificationEventsTable>;

declare module '../../database/schema.js' {
  interface Database {
    email_notifications: EmailNotificationsTable;
    email_delivery_attempts: EmailDeliveryAttemptsTable;
    email_notification_events: EmailNotificationEventsTable;
  }
}

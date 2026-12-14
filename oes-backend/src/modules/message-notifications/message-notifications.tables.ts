import type { Generated, Insertable, Selectable } from 'kysely';

import type { WhatsAppApprovalStatus } from '../../integrations/whatsapp/whatsapp-provider.js';

import type {
  EventSource,
  FallbackState,
  MessageChannel,
  MessageStatus,
} from './message-notifications.rules.js';

/** Tables owned by SMS and WhatsApp notifications (migration 202612070002). */
export interface MessageNotificationsTable {
  id: Generated<string>;
  organization_id: string;
  /** Human-readable id, e.g. `MN-1001`. */
  reference: Generated<string>;
  channel: MessageChannel;
  recipient_user_id: string | null;
  recipient_phone: string;
  recipient_name: string | null;
  event_type: string;
  language: string;
  sms_template_version_id: string | null;
  whatsapp_template_id: string | null;
  template_name: string;
  template_version: number | null;
  description: string;
  /** Placeholder values. Never returned by an API; emptied for sensitive events once sent. */
  payload: Record<string, string>;
  status: Generated<MessageStatus>;
  provider: string | null;
  provider_message_id: string | null;
  reference_module: string | null;
  reference_id: string | null;
  idempotency_key: string;
  attempts: Generated<number>;
  retry_count: Generated<number>;
  manual_retries: Generated<number>;
  max_attempts: number;
  next_attempt_at: Generated<Date>;
  locked_until: Date | null;
  expires_at: Date | null;
  failure_code: string | null;
  failure_reason: string | null;
  queued_at: Generated<Date>;
  sent_at: Date | null;
  delivered_at: Date | null;
  read_at: Date | null;
  failed_at: Date | null;
  fallback_state: Generated<FallbackState>;
  fallback_email_notification_id: string | null;
  fallback_detail: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MessageDeliveryAttemptsTable {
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

export interface MessageNotificationEventsTable {
  id: Generated<string>;
  notification_id: string;
  from_status: MessageStatus | null;
  to_status: MessageStatus;
  source: EventSource;
  detail: string | null;
  provider: string | null;
  provider_event_id: string | null;
  occurred_at: Date;
  created_at: Generated<Date>;
}

export interface WhatsAppTemplatesTable {
  id: Generated<string>;
  organization_id: string;
  provider: string;
  provider_template_name: string;
  language: string;
  body: string;
  variable_count: number;
  approval_status: WhatsAppApprovalStatus;
  listed_by_provider: Generated<boolean>;
  event_type: string | null;
  /** Placeholder names for `{{1}}`, `{{2}}` … in order. */
  variables: Generated<string[]>;
  is_active: Generated<boolean>;
  synced_at: Date;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface NotificationChannelSettingsTable {
  organization_id: string;
  sms_enabled: Generated<boolean>;
  sms_sender_id: string | null;
  dlt_entity_id: string | null;
  whatsapp_enabled: Generated<boolean>;
  last_webhook_at: Date | null;
  last_webhook_provider: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface NotificationPreferencesTable {
  user_id: string;
  organization_id: string;
  sms: Generated<boolean>;
  whatsapp: Generated<boolean>;
  email: Generated<boolean>;
  promotional: Generated<boolean>;
  /** Optional in-app engagement messages (migration 202612230001, docs/engagement-campaigns-api.md). */
  in_app_engagement: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type MessageNotificationRow = Selectable<MessageNotificationsTable>;
export type NewMessageNotificationRow = Insertable<MessageNotificationsTable>;
export type MessageDeliveryAttemptRow = Selectable<MessageDeliveryAttemptsTable>;
export type MessageNotificationEventRow = Selectable<MessageNotificationEventsTable>;
export type WhatsAppTemplateRow = Selectable<WhatsAppTemplatesTable>;
export type ChannelSettingsRow = Selectable<NotificationChannelSettingsTable>;
export type PreferencesRow = Selectable<NotificationPreferencesTable>;

declare module '../../database/schema.js' {
  interface Database {
    message_notifications: MessageNotificationsTable;
    message_delivery_attempts: MessageDeliveryAttemptsTable;
    message_notification_events: MessageNotificationEventsTable;
    whatsapp_templates: WhatsAppTemplatesTable;
    notification_channel_settings: NotificationChannelSettingsTable;
    notification_preferences: NotificationPreferencesTable;
  }
}

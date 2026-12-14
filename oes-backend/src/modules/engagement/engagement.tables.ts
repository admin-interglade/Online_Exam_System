import type { ColumnType, Generated } from 'kysely';

import type {
  CampaignStatus,
  Channel,
  EventType,
  Frequency,
  NotificationStatus,
  ProviderRefType,
  RunStatus,
  StudentStatus,
  TriggerConfig,
  TriggerType,
} from './engagement.rules.js';

/**
 * Kysely types for the engagement tables (migration 202612230001,
 * docs/engagement-campaigns-api.md). `notification_preferences.in_app_engagement` is declared by
 * the message-notifications module. `date` columns are read as text in SQL (`::text`).
 */

type Json<T> = ColumnType<T, string, string>;
type NullableJson<T> = ColumnType<T | null, string | null | undefined, string | null>;
/** A calendar date: written as `YYYY-MM-DD`, read through `::text`. */
type CalendarDate = ColumnType<string, string, string>;

export interface EngagementCampaignsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  description: Generated<string>;
  target: Json<{ studentStatus: StudentStatus; categoryIds: string[]; schoolIds: string[] }>;
  trigger_type: TriggerType;
  trigger_config: Json<TriggerConfig>;
  channels: Channel[];
  template_event: string;
  in_app: NullableJson<{ title: string; message: string }>;
  cadence_frequency: Generated<Frequency>;
  cadence_max_messages: Generated<number>;
  cooldown_hours: Generated<number>;
  max_messages_per_student_per_period: Generated<number>;
  attribution_days: Generated<number>;
  start_date: CalendarDate;
  end_date: CalendarDate;
  status: Generated<CampaignStatus>;
  version: Generated<number>;
  last_material_cursor: Date | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EngagementCampaignRunsTable {
  id: Generated<string>;
  organization_id: string;
  campaign_id: string;
  kind: Generated<'SCHEDULED' | 'MANUAL'>;
  run_at: Generated<Date>;
  finished_at: Date | null;
  target_count: Generated<number>;
  queued_count: Generated<number>;
  skipped_count: Generated<number>;
  failed_count: Generated<number>;
  status: Generated<RunStatus>;
  error: string | null;
}

export interface EngagementNotificationsTable {
  id: Generated<string>;
  organization_id: string;
  campaign_id: string;
  run_id: string | null;
  student_id: string;
  channel: Channel;
  template_event: string;
  status: Generated<NotificationStatus>;
  subject_key: string;
  message_key: string;
  material_id: string | null;
  exam_id: string | null;
  idempotency_key: string;
  provider_ref_type: ProviderRefType | null;
  provider_ref_id: string | null;
  provider_message_id: string | null;
  queued_at: Generated<Date>;
  sent_at: Date | null;
  delivered_at: Date | null;
  opened_at: Date | null;
  clicked_at: Date | null;
  failure_reason: string | null;
  status_synced_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EngagementEventsTable {
  id: Generated<string>;
  organization_id: string;
  student_id: string;
  campaign_id: string | null;
  notification_id: string | null;
  event_type: EventType;
  material_id: string | null;
  practice_test_id: string | null;
  exam_id: string | null;
  source: Generated<'CLIENT' | 'SERVER'>;
  metadata: Generated<Record<string, string>>;
  subject_key: Generated<string>;
  minute_bucket: Date;
  created_at: Generated<Date>;
}

export interface EngagementMetricsDailyTable {
  organization_id: string;
  day: CalendarDate;
  campaign_id: string;
  channel: Channel;
  audience: Generated<number>;
  queued: Generated<number>;
  sent: Generated<number>;
  delivered: Generated<number>;
  opened: Generated<number>;
  clicked: Generated<number>;
  failed: Generated<number>;
  material_views: Generated<number>;
  practice_starts: Generated<number>;
  practice_completions: Generated<number>;
  reregistration_started: Generated<number>;
  reregistration_completed: Generated<number>;
  refreshed_at: Generated<Date>;
}

declare module '../../database/schema.js' {
  interface Database {
    engagement_campaigns: EngagementCampaignsTable;
    engagement_campaign_runs: EngagementCampaignRunsTable;
    engagement_notifications: EngagementNotificationsTable;
    engagement_events: EngagementEventsTable;
    engagement_metrics_daily: EngagementMetricsDailyTable;
  }
}

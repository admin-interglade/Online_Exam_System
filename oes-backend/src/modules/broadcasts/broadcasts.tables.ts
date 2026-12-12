import type { Generated, Insertable, Selectable } from 'kysely';

import type {
  BroadcastChannel,
  BroadcastStatus,
  SendMode,
  SkipReason,
  TargetType,
} from './broadcasts.rules.js';

/** Tables owned by broadcast announcements and exam reminders (migration 202612070003). */
export interface BroadcastsTable {
  id: Generated<string>;
  organization_id: string;
  /** Human-readable id, e.g. `BC-1001`. */
  reference: Generated<string>;
  title: string;
  message: string;
  target_type: TargetType;
  school_ids: Generated<string[]>;
  category_ids: Generated<string[]>;
  exam_level_ids: Generated<string[]>;
  channels: BroadcastChannel[];
  send_mode: SendMode;
  scheduled_at: Date | null;
  status: BroadcastStatus;
  total_recipients: Generated<number>;
  client_request_id: string | null;
  locked_until: Date | null;
  started_at: Date | null;
  recipients_resolved_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  failure_reason: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface BroadcastRecipientsTable {
  id: Generated<string>;
  broadcast_id: string;
  user_id: string;
  channel: BroadcastChannel;
  state: 'QUEUED' | 'SKIPPED';
  skip_reason: SkipReason | null;
  email_notification_id: string | null;
  message_notification_id: string | null;
  in_app_notification_id: string | null;
  created_at: Generated<Date>;
}

export interface ExamReminderSettingsTable {
  organization_id: string;
  enabled: Generated<boolean>;
  intervals_hours: Generated<number[]>;
  channels: Generated<BroadcastChannel[]>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface ExamReminderDispatchesTable {
  id: Generated<string>;
  exam_id: string;
  exam_starts_at: Date;
  interval_hours: number;
  outcome: 'SENT' | 'SUPERSEDED';
  recipients: Generated<number>;
  created_at: Generated<Date>;
}

export type BroadcastRow = Selectable<BroadcastsTable>;
export type NewBroadcastRow = Insertable<BroadcastsTable>;

declare module '../../database/schema.js' {
  interface Database {
    broadcasts: BroadcastsTable;
    broadcast_recipients: BroadcastRecipientsTable;
    exam_reminder_settings: ExamReminderSettingsTable;
    exam_reminder_dispatches: ExamReminderDispatchesTable;
  }
}

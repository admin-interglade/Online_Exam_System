/** Models of broadcast announcements and exam reminders (oes-backend `broadcasts` module). */

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface Page<TItem> {
  items: TItem[];
  page: PageMeta;
}

export type TargetType = 'ALL' | 'SCHOOL' | 'CATEGORY' | 'LEVEL' | 'COMBINATION';
export type BroadcastChannel = 'EMAIL' | 'SMS' | 'IN_APP';
export type SendMode = 'IMMEDIATE' | 'SCHEDULED';
export type BroadcastStatus = 'SCHEDULED' | 'PROCESSING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
export type BroadcastAction = 'EDIT' | 'CANCEL';
export type BroadcastSortField = 'createdAt' | 'scheduledAt' | 'title';

export interface CodeLabel {
  code: string;
  label: string;
}

export interface NamedTarget {
  id: string;
  name: string;
}

export interface TargetOptions {
  targetTypes: { code: TargetType; label: string }[];
  channels: { code: BroadcastChannel; label: string }[];
  schools: NamedTarget[];
  categories: NamedTarget[];
  examLevels: NamedTarget[];
  /** Scheduled dates and times are in this zone. */
  timeZone: string;
  limits: { title: number; message: number };
}

/** What decides who receives a broadcast. The backend turns it into students. */
export interface Targeting {
  targetType: TargetType;
  schoolIds: string[];
  categoryIds: string[];
  examLevelIds: string[];
}

export interface PreviewRequest extends Targeting {
  channels: BroadcastChannel[];
}

export interface ChannelPreview {
  channel: BroadcastChannel;
  label: string;
  eligible: number;
  /** False when nothing can be sent on the channel now; `issue` says why. */
  ready: boolean;
  issue: string | null;
}

/** Counts only: the students themselves never reach the browser. */
export interface AudiencePreview {
  totalEligible: number;
  channels: ChannelPreview[];
  generatedAt: string;
}

export interface BroadcastSummary {
  broadcastId: string;
  reference: string;
  title: string;
  targetType: TargetType;
  targetTypeLabel: string;
  channels: BroadcastChannel[];
  sendMode: SendMode;
  scheduledAt: string | null;
  status: BroadcastStatus;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  pendingCount: number;
  createdAt: string;
  createdBy: string | null;
  allowedActions: BroadcastAction[];
}

export interface Broadcast extends BroadcastSummary {
  message: string;
  targets: { schools: NamedTarget[]; categories: NamedTarget[]; examLevels: NamedTarget[] };
  timeZone: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  failureReason: string | null;
  updatedAt: string;
}

export interface BroadcastContent extends Targeting {
  title: string;
  message: string;
  channels: BroadcastChannel[];
}

export type BroadcastInput = BroadcastContent &
  (
    | { sendMode: 'IMMEDIATE'; clientRequestId: string }
    | {
        sendMode: 'SCHEDULED';
        scheduledDate: string;
        scheduledTime: string;
        clientRequestId: string;
      }
  );

export interface BroadcastUpdate extends BroadcastContent {
  scheduledDate: string;
  scheduledTime: string;
}

export interface BroadcastListQuery {
  q: string;
  status: BroadcastStatus | null;
  channel: BroadcastChannel | null;
  targetType: TargetType | null;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
  sort: { field: BroadcastSortField; direction: 'asc' | 'desc' };
}

export interface ChannelStatistics {
  total: number;
  queued: number;
  /** Includes the delivered ones. */
  sent: number;
  delivered: number;
  /** Includes `skipped`. */
  failed: number;
  skipped: number;
}

export interface BroadcastStatistics {
  broadcastId: string;
  status: BroadcastStatus;
  channels: BroadcastChannel[];
  totalRecipients: number;
  recipientsResolved: boolean;
  totals: {
    total: number;
    successful: number;
    delivered: number;
    failed: number;
    pending: number;
    deliveryRate: number | null;
    failureRate: number | null;
  };
  email: ChannelStatistics | null;
  sms: ChannelStatistics | null;
  inApp: { created: number; read: number; unread: number } | null;
  generatedAt: string;
}

export interface FailedDelivery {
  id: string;
  studentName: string | null;
  channel: BroadcastChannel;
  /** Masked by the backend. */
  recipient: string;
  state: 'FAILED' | 'SKIPPED';
  reason: string;
  notificationStatus: string | null;
  retryCount: number | null;
  emailNotificationId: string | null;
  messageNotificationId: string | null;
  createdAt: string;
}

export interface FailedDeliveryQuery {
  channel: BroadcastChannel | null;
  page: number;
  pageSize: number;
}

export interface ReminderSettings {
  enabled: boolean;
  /** Hours before the exam, longest first. */
  intervalsHours: number[];
  channels: BroadcastChannel[];
  availableChannels: { code: BroadcastChannel; label: string }[];
  limits: { maxIntervals: number; minHours: number; maxHours: number };
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface ReminderSettingsInput {
  enabled: boolean;
  intervalsHours: number[];
  channels: BroadcastChannel[];
}

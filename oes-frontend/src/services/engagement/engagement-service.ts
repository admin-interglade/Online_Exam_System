import { http } from '@/services/api/api-client';
import { ENGAGEMENT_CAMPAIGN_ENDPOINTS, STUDENT_ENGAGEMENT_ENDPOINTS } from '@/services/endpoints';
import {
  type Campaign,
  type CampaignDetail,
  type CampaignInput,
  type CampaignListQuery,
  type CampaignOptions,
  type CampaignPage,
  type CampaignStatus,
  type CampaignUpdate,
  type CommunicationPreferences,
  type EngagementMetrics,
  type EngagementNotificationPage,
  type EngagementNotificationQuery,
  type MetricsQuery,
  type OpenedNotification,
  type UpcomingReminder,
} from '@/types/engagement';

import {
  parseCampaign,
  parseCampaignDetail,
  parseCampaignOptions,
  parseCampaignPage,
  parseMetrics,
  parseNotificationPage,
  parseOpened,
  parsePreferences,
  parseReminders,
} from './engagement-parsers';

export const ENGAGEMENT_CAMPAIGN_KEYS = {
  all: ['engagement-campaigns'] as const,
  options: () => [...ENGAGEMENT_CAMPAIGN_KEYS.all, 'options'] as const,
  lists: () => [...ENGAGEMENT_CAMPAIGN_KEYS.all, 'list'] as const,
  list: (query: CampaignListQuery) => [...ENGAGEMENT_CAMPAIGN_KEYS.lists(), query] as const,
  detail: (id: string) => [...ENGAGEMENT_CAMPAIGN_KEYS.all, 'detail', id] as const,
  metrics: (query: MetricsQuery) => ['engagement-metrics', query] as const,
};

export const STUDENT_ENGAGEMENT_KEYS = {
  all: ['student', 'engagement'] as const,
  notifications: (query: EngagementNotificationQuery) =>
    [...STUDENT_ENGAGEMENT_KEYS.all, 'notifications', query] as const,
  preferences: () => [...STUDENT_ENGAGEMENT_KEYS.all, 'preferences'] as const,
  reminders: () => [...STUDENT_ENGAGEMENT_KEYS.all, 'reminders'] as const,
};

/** Only filters that are set are sent. */
export function campaignListParams(query: CampaignListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.status) params.status = query.status;
  if (query.triggerType) params.triggerType = query.triggerType;
  return params;
}

export function metricsParams(query: MetricsQuery): Record<string, string> {
  const params: Record<string, string> = {};
  if (query.from && query.to) {
    params.from = query.from;
    params.to = query.to;
  }
  if (query.campaignId) params.campaignId = query.campaignId;
  if (query.channel) params.channel = query.channel;
  return params;
}

/**
 * Admin engagement campaigns. The organization is the session's; the server validates every field
 * again and its `details[]` reach the form as field errors.
 */
export const engagementCampaignService = {
  async fetchOptions(signal?: AbortSignal): Promise<CampaignOptions> {
    return parseCampaignOptions(
      await http.get<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.options, { signal }),
    );
  },

  async fetchCampaigns(query: CampaignListQuery, signal?: AbortSignal): Promise<CampaignPage> {
    return parseCampaignPage(
      await http.get<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.list, {
        signal,
        params: campaignListParams(query),
      }),
    );
  },

  async fetchCampaign(id: string, signal?: AbortSignal): Promise<CampaignDetail> {
    return parseCampaignDetail(
      await http.get<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.detail(id), { signal }),
    );
  },

  async createCampaign(input: CampaignInput): Promise<Campaign> {
    return parseCampaign(await http.post<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.list, input));
  },

  /** Full replace; a stale `version` is a 409 `CAMPAIGN_VERSION_CONFLICT`. */
  async updateCampaign(id: string, input: CampaignUpdate): Promise<Campaign> {
    return parseCampaign(await http.put<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.detail(id), input));
  },

  /** Pause or resume. Activating needs a valid configuration (422 `CAMPAIGN_INVALID`). */
  async changeStatus(id: string, status: Extract<CampaignStatus, 'ACTIVE' | 'PAUSED'>) {
    return parseCampaign(
      await http.patch<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.status(id), { status }),
    );
  },

  /** Counts and rates only. */
  async fetchMetrics(query: MetricsQuery, signal?: AbortSignal): Promise<EngagementMetrics> {
    return parseMetrics(
      await http.get<unknown>(ENGAGEMENT_CAMPAIGN_ENDPOINTS.metrics, {
        signal,
        params: metricsParams(query),
      }),
    );
  },
};

export const CAMPAIGN_VERSION_CONFLICT_CODE = 'CAMPAIGN_VERSION_CONFLICT';
export const CAMPAIGN_NAME_TAKEN_CODE = 'CAMPAIGN_NAME_TAKEN';
export const CAMPAIGN_INVALID_CODE = 'CAMPAIGN_INVALID';
export const ENGAGEMENT_NOTIFICATION_NOT_FOUND_CODE = 'ENGAGEMENT_NOTIFICATION_NOT_FOUND';

/** The signed-in student's engagement messages and preferences; no student id is ever sent. */
export const studentEngagementService = {
  async fetchNotifications(
    query: EngagementNotificationQuery,
    signal?: AbortSignal,
  ): Promise<EngagementNotificationPage> {
    return parseNotificationPage(
      await http.get<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.notifications, {
        signal,
        params: {
          page: String(query.page),
          pageSize: String(query.pageSize),
          ...(query.unreadOnly ? { unread: 'true' } : {}),
        },
      }),
    );
  },

  /** Idempotent. Returns the in-app `link` to go to (checked again before it is followed). */
  async openNotification(id: string): Promise<OpenedNotification> {
    return parseOpened(
      await http.post<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.openNotification(id), {}),
    );
  },

  async fetchPreferences(signal?: AbortSignal): Promise<CommunicationPreferences> {
    return parsePreferences(
      await http.get<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.preferences, { signal }),
    );
  },

  async savePreferences(input: CommunicationPreferences): Promise<CommunicationPreferences> {
    return parsePreferences(
      await http.put<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.preferences, {
        email: input.email,
        sms: input.sms,
        inApp: input.inApp,
      }),
    );
  },

  /** What the server has scheduled for the next eligible cycle; nothing is computed here. */
  async fetchReattemptReminders(signal?: AbortSignal): Promise<UpcomingReminder[]> {
    return parseReminders(
      await http.get<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.reattemptReminders, { signal }),
    );
  },
};

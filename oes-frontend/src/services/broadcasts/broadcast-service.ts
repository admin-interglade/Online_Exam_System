import { http } from '@/services/api/api-client';
import { BROADCAST_ENDPOINTS } from '@/services/endpoints';
import {
  type AudiencePreview,
  type Broadcast,
  type BroadcastInput,
  type BroadcastListQuery,
  type BroadcastStatistics,
  type BroadcastSummary,
  type BroadcastUpdate,
  type FailedDelivery,
  type FailedDeliveryQuery,
  type Page,
  type PreviewRequest,
  type ReminderSettings,
  type ReminderSettingsInput,
  type TargetOptions,
} from '@/types/broadcasts';

import {
  parseBroadcast,
  parseBroadcastPage,
  parseFailedDeliveryPage,
  parsePreview,
  parseReminderSettings,
  parseStatistics,
  parseTargetOptions,
} from './broadcast-parsers';

export const BROADCAST_QUERY_KEYS = {
  all: ['broadcasts'] as const,
  options: () => [...BROADCAST_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...BROADCAST_QUERY_KEYS.all, 'list'] as const,
  list: (query: BroadcastListQuery) => [...BROADCAST_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...BROADCAST_QUERY_KEYS.all, 'detail', id] as const,
  statistics: (id: string) => [...BROADCAST_QUERY_KEYS.all, 'statistics', id] as const,
  failedDeliveries: (id: string, query: FailedDeliveryQuery) =>
    [...BROADCAST_QUERY_KEYS.all, 'failed-deliveries', id, query] as const,
  reminderSettings: () => ['exam-reminder-settings'] as const,
};

/** Only filters that are set are sent; the backend rejects empty values. */
export function broadcastListParams(query: BroadcastListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.status) params.status = query.status;
  if (query.channel) params.channel = query.channel;
  if (query.targetType) params.targetType = query.targetType;
  if (query.from) params.from = query.from;
  if (query.to) params.to = query.to;
  return params;
}

/**
 * Broadcast announcements for Portal Admins. Every call throws ApiError on failure. Nothing is
 * sent from the browser: the backend queues the notifications and reports their status.
 */
export const broadcastService = {
  async fetchTargetOptions(signal?: AbortSignal): Promise<TargetOptions> {
    return parseTargetOptions(
      await http.get<unknown>(BROADCAST_ENDPOINTS.targetOptions, { signal }),
    );
  },

  /** Counts for an audience. The students themselves are never returned. */
  async previewAudience(request: PreviewRequest): Promise<AudiencePreview> {
    return parsePreview(await http.post<unknown>(BROADCAST_ENDPOINTS.preview, request));
  },

  async fetchBroadcasts(
    query: BroadcastListQuery,
    signal?: AbortSignal,
  ): Promise<Page<BroadcastSummary>> {
    return parseBroadcastPage(
      await http.get<unknown>(BROADCAST_ENDPOINTS.list, {
        signal,
        params: broadcastListParams(query),
      }),
    );
  },

  async fetchBroadcast(id: string, signal?: AbortSignal): Promise<Broadcast> {
    return parseBroadcast(await http.get<unknown>(BROADCAST_ENDPOINTS.detail(id), { signal }));
  },

  /** Sends now or schedules. The same `clientRequestId` never creates a second broadcast. */
  async createBroadcast(input: BroadcastInput): Promise<Broadcast> {
    return parseBroadcast(await http.post<unknown>(BROADCAST_ENDPOINTS.list, input));
  },

  async updateBroadcast(id: string, input: BroadcastUpdate): Promise<Broadcast> {
    return parseBroadcast(await http.put<unknown>(BROADCAST_ENDPOINTS.detail(id), input));
  },

  async cancelBroadcast(id: string): Promise<Broadcast> {
    return parseBroadcast(await http.post<unknown>(BROADCAST_ENDPOINTS.cancel(id), {}));
  },

  async fetchStatistics(id: string, signal?: AbortSignal): Promise<BroadcastStatistics> {
    return parseStatistics(await http.get<unknown>(BROADCAST_ENDPOINTS.statistics(id), { signal }));
  },

  async fetchFailedDeliveries(
    id: string,
    query: FailedDeliveryQuery,
    signal?: AbortSignal,
  ): Promise<Page<FailedDelivery>> {
    return parseFailedDeliveryPage(
      await http.get<unknown>(BROADCAST_ENDPOINTS.failedDeliveries(id), {
        signal,
        params: {
          page: String(query.page),
          pageSize: String(query.pageSize),
          ...(query.channel ? { channel: query.channel } : {}),
        },
      }),
    );
  },

  async fetchReminderSettings(signal?: AbortSignal): Promise<ReminderSettings> {
    return parseReminderSettings(
      await http.get<unknown>(BROADCAST_ENDPOINTS.reminderSettings, { signal }),
    );
  },

  async updateReminderSettings(input: ReminderSettingsInput): Promise<ReminderSettings> {
    return parseReminderSettings(
      await http.put<unknown>(BROADCAST_ENDPOINTS.reminderSettings, input),
    );
  },
};

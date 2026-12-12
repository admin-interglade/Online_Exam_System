import { http } from '@/services/api/api-client';
import {
  MESSAGE_NOTIFICATION_ENDPOINTS,
  NOTIFICATION_CHANNEL_ENDPOINTS,
  SMS_TEMPLATE_ENDPOINTS,
  STUDENT_NOTIFICATION_ENDPOINTS,
  WHATSAPP_TEMPLATE_ENDPOINTS,
} from '@/services/endpoints';
import {
  type ChannelSettings,
  type ChannelSettingsInput,
  type MessageFilters,
  type MessageNotification,
  type MessageNotificationListQuery,
  type MessageNotificationOptions,
  type MessageNotificationSummary,
  type MessageSummary,
  type NotificationPreferences,
  type Page,
  type PreferenceValues,
  type SmsPreview,
  type SmsPreviewRequest,
  type SmsTemplate,
  type SmsTemplateInput,
  type SmsTemplateListQuery,
  type SmsTemplateOptions,
  type SmsTemplateSummary,
  type SmsTemplateUpdate,
  type SmsTemplateVersionSummary,
  type StudentHistoryOptions,
  type StudentHistoryQuery,
  type StudentNotification,
  type WhatsappTemplate,
  type WhatsappTemplateList,
  type WhatsappTemplateMapping,
} from '@/types/messaging';

import {
  parseChannelSettings,
  parseMessageNotification,
  parseMessageNotificationOptions,
  parseMessageNotificationPage,
  parseMessageSummary,
  parsePreferences,
  parseSmsPreview,
  parseSmsTemplate,
  parseSmsTemplateOptions,
  parseSmsTemplatePage,
  parseSmsTemplateVersions,
  parseStudentHistoryOptions,
  parseStudentNotificationPage,
  parseWhatsappTemplate,
  parseWhatsappTemplateList,
} from './messaging-parsers';

export const SMS_TEMPLATE_QUERY_KEYS = {
  all: ['sms-templates'] as const,
  options: () => [...SMS_TEMPLATE_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...SMS_TEMPLATE_QUERY_KEYS.all, 'list'] as const,
  list: (query: SmsTemplateListQuery) => [...SMS_TEMPLATE_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...SMS_TEMPLATE_QUERY_KEYS.all, 'detail', id] as const,
  versions: (id: string) => [...SMS_TEMPLATE_QUERY_KEYS.all, 'versions', id] as const,
};

export const WHATSAPP_TEMPLATE_QUERY_KEYS = { all: ['whatsapp-templates'] as const };

export const MESSAGE_NOTIFICATION_QUERY_KEYS = {
  all: ['message-notifications'] as const,
  options: () => [...MESSAGE_NOTIFICATION_QUERY_KEYS.all, 'options'] as const,
  summaries: () => [...MESSAGE_NOTIFICATION_QUERY_KEYS.all, 'summary'] as const,
  summary: (filters: MessageFilters) =>
    [...MESSAGE_NOTIFICATION_QUERY_KEYS.summaries(), filters] as const,
  lists: () => [...MESSAGE_NOTIFICATION_QUERY_KEYS.all, 'list'] as const,
  list: (query: MessageNotificationListQuery) =>
    [...MESSAGE_NOTIFICATION_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...MESSAGE_NOTIFICATION_QUERY_KEYS.all, 'detail', id] as const,
};

export const NOTIFICATION_CHANNEL_QUERY_KEYS = { all: ['notification-channels'] as const };

export const STUDENT_NOTIFICATION_QUERY_KEYS = {
  preferences: ['student-notification-preferences'] as const,
  historyOptions: ['student-notification-history', 'options'] as const,
  history: (query: StudentHistoryQuery) => ['student-notification-history', query] as const,
};

const sortParam = (sort: { field: string; direction: 'asc' | 'desc' }) =>
  `${sort.direction === 'desc' ? '-' : ''}${sort.field}`;

/** Only filters that are set are sent; the backend rejects empty values. */
export function smsTemplateListParams(query: SmsTemplateListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: sortParam(query.sort),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.eventType) params.eventType = query.eventType;
  if (query.language) params.language = query.language;
  if (query.status) params.status = query.status;
  return params;
}

export function messageFilterParams(filters: MessageFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.eventType) params.eventType = filters.eventType;
  if (filters.channel) params.channel = filters.channel;
  if (filters.status) params.status = filters.status;
  if (filters.provider) params.provider = filters.provider;
  if (filters.recipient.trim() !== '') params.recipient = filters.recipient.trim();
  if (filters.from) params.from = filters.from;
  if (filters.to) params.to = filters.to;
  return params;
}

export function messageListParams(query: MessageNotificationListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: sortParam(query.sort),
    ...messageFilterParams(query),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  return params;
}

export function studentHistoryParams(query: StudentHistoryQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.channel) params.channel = query.channel;
  if (query.from) params.from = query.from;
  if (query.to) params.to = query.to;
  return params;
}

/** SMS template management for Portal Admins. Every call throws ApiError on failure. */
export const smsTemplateService = {
  async fetchOptions(signal?: AbortSignal): Promise<SmsTemplateOptions> {
    return parseSmsTemplateOptions(
      await http.get<unknown>(SMS_TEMPLATE_ENDPOINTS.options, { signal }),
    );
  },

  async fetchTemplates(
    query: SmsTemplateListQuery,
    signal?: AbortSignal,
  ): Promise<Page<SmsTemplateSummary>> {
    return parseSmsTemplatePage(
      await http.get<unknown>(SMS_TEMPLATE_ENDPOINTS.list, {
        signal,
        params: smsTemplateListParams(query),
      }),
    );
  },

  async fetchTemplate(id: string, signal?: AbortSignal): Promise<SmsTemplate> {
    return parseSmsTemplate(await http.get<unknown>(SMS_TEMPLATE_ENDPOINTS.detail(id), { signal }));
  },

  async createTemplate(input: SmsTemplateInput): Promise<SmsTemplate> {
    return parseSmsTemplate(await http.post<unknown>(SMS_TEMPLATE_ENDPOINTS.list, input));
  },

  async updateTemplate(id: string, input: SmsTemplateUpdate): Promise<SmsTemplate> {
    return parseSmsTemplate(await http.put<unknown>(SMS_TEMPLATE_ENDPOINTS.detail(id), input));
  },

  /** Activates the latest version (or `version`), or deactivates the template. */
  async changeStatus(
    id: string,
    change: { status: 'ACTIVE' | 'INACTIVE'; version?: number },
  ): Promise<SmsTemplate> {
    return parseSmsTemplate(await http.patch<unknown>(SMS_TEMPLATE_ENDPOINTS.status(id), change));
  },

  async fetchVersions(id: string, signal?: AbortSignal): Promise<SmsTemplateVersionSummary[]> {
    return parseSmsTemplateVersions(
      await http.get<unknown>(SMS_TEMPLATE_ENDPOINTS.versions(id), { signal }),
    );
  },

  /** Validated and rendered by the backend with sample data. Nothing is stored. */
  async preview(request: SmsPreviewRequest, signal?: AbortSignal): Promise<SmsPreview> {
    if (request.kind === 'saved') {
      return parseSmsPreview(
        await http.post<unknown>(
          SMS_TEMPLATE_ENDPOINTS.preview(request.templateId),
          request.version === undefined ? {} : { version: request.version },
          { signal },
        ),
      );
    }
    if (request.templateId) {
      return parseSmsPreview(
        await http.post<unknown>(
          SMS_TEMPLATE_ENDPOINTS.preview(request.templateId),
          { content: request.content },
          { signal },
        ),
      );
    }
    return parseSmsPreview(
      await http.post<unknown>(
        SMS_TEMPLATE_ENDPOINTS.previewDraft,
        { eventType: request.eventType, ...request.content },
        { signal },
      ),
    );
  },
};

/** The provider's WhatsApp templates. The approval status is read, never written. */
export const whatsappTemplateService = {
  async fetchTemplates(signal?: AbortSignal): Promise<WhatsappTemplateList> {
    return parseWhatsappTemplateList(
      await http.get<unknown>(WHATSAPP_TEMPLATE_ENDPOINTS.list, { signal }),
    );
  },

  async sync(): Promise<WhatsappTemplateList> {
    return parseWhatsappTemplateList(
      await http.post<unknown>(WHATSAPP_TEMPLATE_ENDPOINTS.sync, {}),
    );
  },

  async updateMapping(id: string, mapping: WhatsappTemplateMapping): Promise<WhatsappTemplate> {
    return parseWhatsappTemplate(
      await http.patch<unknown>(WHATSAPP_TEMPLATE_ENDPOINTS.detail(id), mapping),
    );
  },
};

/** SMS / WhatsApp notification dashboard and history for administrators. */
export const messageNotificationService = {
  async fetchOptions(signal?: AbortSignal): Promise<MessageNotificationOptions> {
    return parseMessageNotificationOptions(
      await http.get<unknown>(MESSAGE_NOTIFICATION_ENDPOINTS.options, { signal }),
    );
  },

  async fetchSummary(filters: MessageFilters, signal?: AbortSignal): Promise<MessageSummary> {
    return parseMessageSummary(
      await http.get<unknown>(MESSAGE_NOTIFICATION_ENDPOINTS.summary, {
        signal,
        params: messageFilterParams(filters),
      }),
    );
  },

  async fetchNotifications(
    query: MessageNotificationListQuery,
    signal?: AbortSignal,
  ): Promise<Page<MessageNotificationSummary>> {
    return parseMessageNotificationPage(
      await http.get<unknown>(MESSAGE_NOTIFICATION_ENDPOINTS.list, {
        signal,
        params: messageListParams(query),
      }),
    );
  },

  async fetchNotification(id: string, signal?: AbortSignal): Promise<MessageNotification> {
    return parseMessageNotification(
      await http.get<unknown>(MESSAGE_NOTIFICATION_ENDPOINTS.detail(id), { signal }),
    );
  },

  /** One request per confirmed click: the backend queues the message; nothing is retried here. */
  async retry(id: string): Promise<MessageNotification> {
    return parseMessageNotification(
      await http.post<unknown>(MESSAGE_NOTIFICATION_ENDPOINTS.retry(id), {}),
    );
  },
};

export const notificationChannelService = {
  async fetchSettings(signal?: AbortSignal): Promise<ChannelSettings> {
    return parseChannelSettings(
      await http.get<unknown>(NOTIFICATION_CHANNEL_ENDPOINTS.settings, { signal }),
    );
  },

  async updateSettings(input: ChannelSettingsInput): Promise<ChannelSettings> {
    return parseChannelSettings(
      await http.put<unknown>(NOTIFICATION_CHANNEL_ENDPOINTS.settings, input),
    );
  },
};

/** The signed-in student's own preferences and notification history. */
export const studentNotificationService = {
  async fetchPreferences(signal?: AbortSignal): Promise<NotificationPreferences> {
    return parsePreferences(
      await http.get<unknown>(STUDENT_NOTIFICATION_ENDPOINTS.preferences, { signal }),
    );
  },

  async updatePreferences(values: PreferenceValues): Promise<NotificationPreferences> {
    return parsePreferences(
      await http.put<unknown>(STUDENT_NOTIFICATION_ENDPOINTS.preferences, values),
    );
  },

  async fetchHistoryOptions(signal?: AbortSignal): Promise<StudentHistoryOptions> {
    return parseStudentHistoryOptions(
      await http.get<unknown>(STUDENT_NOTIFICATION_ENDPOINTS.historyOptions, { signal }),
    );
  },

  async fetchHistory(
    query: StudentHistoryQuery,
    signal?: AbortSignal,
  ): Promise<Page<StudentNotification>> {
    return parseStudentNotificationPage(
      await http.get<unknown>(STUDENT_NOTIFICATION_ENDPOINTS.history, {
        signal,
        params: studentHistoryParams(query),
      }),
    );
  },
};

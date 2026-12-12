import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  MESSAGE_NOTIFICATION_QUERY_KEYS,
  messageNotificationService,
  NOTIFICATION_CHANNEL_QUERY_KEYS,
  notificationChannelService,
  SMS_TEMPLATE_QUERY_KEYS,
  smsTemplateService,
  STUDENT_NOTIFICATION_QUERY_KEYS,
  studentNotificationService,
  WHATSAPP_TEMPLATE_QUERY_KEYS,
  whatsappTemplateService,
} from '@/services/messaging/messaging-service';
import {
  type ChannelSettingsInput,
  type MessageFilters,
  type MessageNotificationListQuery,
  type PreferenceValues,
  type SmsPreviewRequest,
  type SmsTemplate,
  type SmsTemplateInput,
  type SmsTemplateListQuery,
  type SmsTemplateUpdate,
  type StudentHistoryQuery,
  type WhatsappTemplateMapping,
} from '@/types/messaging';

/**
 * SMS / WhatsApp template, notification, channel and preference queries (oes-backend
 * docs/messaging-api.md). The screens render their own loading, empty and error states, so the
 * global error toast is suppressed. Expired sessions are still handled by the auth interceptor.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

/** Catalogs change only with a backend release or a configuration change. */
const OPTIONS_STALE_MS = 10 * 60_000;

/** How often an unfinished delivery is read again. The backend owns every status. */
export const DELIVERY_POLL_MS = 15_000;

// --- SMS templates ------------------------------------------------------------------------------

export function useSmsTemplateOptions() {
  return useQuery({
    queryKey: SMS_TEMPLATE_QUERY_KEYS.options(),
    queryFn: ({ signal }) => smsTemplateService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

export function useSmsTemplates(query: SmsTemplateListQuery) {
  return useQuery({
    queryKey: SMS_TEMPLATE_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => smsTemplateService.fetchTemplates(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useSmsTemplate(id: string) {
  return useQuery({
    queryKey: SMS_TEMPLATE_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => smsTemplateService.fetchTemplate(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

export function useSmsTemplateVersions(id: string) {
  return useQuery({
    queryKey: SMS_TEMPLATE_QUERY_KEYS.versions(id),
    queryFn: ({ signal }) => smsTemplateService.fetchVersions(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

/** After a change: this template is known, its versions and every list are stale. */
function useRefreshSmsTemplate() {
  const queryClient = useQueryClient();
  return (template: SmsTemplate) => {
    queryClient.setQueryData(SMS_TEMPLATE_QUERY_KEYS.detail(template.id), template);
    void queryClient.invalidateQueries({ queryKey: SMS_TEMPLATE_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: SMS_TEMPLATE_QUERY_KEYS.versions(template.id) });
    void queryClient.invalidateQueries({ queryKey: NOTIFICATION_CHANNEL_QUERY_KEYS.all });
  };
}

export function useCreateSmsTemplate() {
  const refresh = useRefreshSmsTemplate();
  return useMutation({
    mutationFn: (input: SmsTemplateInput) => smsTemplateService.createTemplate(input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateSmsTemplate(id: string) {
  const refresh = useRefreshSmsTemplate();
  return useMutation({
    mutationFn: (input: SmsTemplateUpdate) => smsTemplateService.updateTemplate(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useChangeSmsTemplateStatus() {
  const refresh = useRefreshSmsTemplate();
  return useMutation({
    mutationFn: ({
      id,
      ...change
    }: {
      id: string;
      status: 'ACTIVE' | 'INACTIVE';
      version?: number;
    }) => smsTemplateService.changeStatus(id, change),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

/**
 * The backend's validation, character count and rendered message for some content. Nothing is
 * stored, so nothing is cached beyond the request; `request` is null while there is nothing to
 * check. The previous result stays visible while the next one loads.
 */
export function useSmsPreview(request: SmsPreviewRequest | null) {
  return useQuery({
    queryKey: [...SMS_TEMPLATE_QUERY_KEYS.all, 'preview', request],
    queryFn: ({ signal }) => {
      if (!request) throw new Error('No preview was requested.');
      return smsTemplateService.preview(request, signal);
    },
    enabled: request !== null,
    placeholderData: keepPreviousData,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

// --- WhatsApp templates -------------------------------------------------------------------------

export function useWhatsappTemplates() {
  return useQuery({
    queryKey: WHATSAPP_TEMPLATE_QUERY_KEYS.all,
    queryFn: ({ signal }) => whatsappTemplateService.fetchTemplates(signal),
    meta: OWN_ERROR_UI,
  });
}

export function useSyncWhatsappTemplates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => whatsappTemplateService.sync(),
    onSuccess: (result) => {
      queryClient.setQueryData(WHATSAPP_TEMPLATE_QUERY_KEYS.all, result);
      void queryClient.invalidateQueries({ queryKey: NOTIFICATION_CHANNEL_QUERY_KEYS.all });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateWhatsappTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mapping }: { id: string; mapping: WhatsappTemplateMapping }) =>
      whatsappTemplateService.updateMapping(id, mapping),
    // Activating one template can switch another one off, so the whole list is read again.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: WHATSAPP_TEMPLATE_QUERY_KEYS.all });
      void queryClient.invalidateQueries({ queryKey: NOTIFICATION_CHANNEL_QUERY_KEYS.all });
    },
    meta: OWN_ERROR_UI,
  });
}

// --- notifications ------------------------------------------------------------------------------

export function useMessageNotificationOptions() {
  return useQuery({
    queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.options(),
    queryFn: ({ signal }) => messageNotificationService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

export function useMessageSummary(filters: MessageFilters) {
  return useQuery({
    queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.summary(filters),
    queryFn: ({ signal }) => messageNotificationService.fetchSummary(filters, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useMessageNotifications(query: MessageNotificationListQuery) {
  return useQuery({
    queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => messageNotificationService.fetchNotifications(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

/** Read again every few seconds while the delivery is not finished (queued or awaiting a receipt). */
export function useMessageNotification(id: string) {
  return useQuery({
    queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => messageNotificationService.fetchNotification(id, signal),
    enabled: id !== '',
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'QUEUED' || status === 'SENT' ? DELIVERY_POLL_MS : false;
    },
    meta: OWN_ERROR_UI,
  });
}

export function useRetryMessageNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => messageNotificationService.retry(id),
    retry: false,
    onSuccess: (notification) => {
      queryClient.setQueryData(
        MESSAGE_NOTIFICATION_QUERY_KEYS.detail(notification.notificationId),
        notification,
      );
      void queryClient.invalidateQueries({ queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.lists() });
      void queryClient.invalidateQueries({ queryKey: MESSAGE_NOTIFICATION_QUERY_KEYS.summaries() });
    },
    meta: OWN_ERROR_UI,
  });
}

// --- channel configuration ----------------------------------------------------------------------

export function useChannelSettings() {
  return useQuery({
    queryKey: NOTIFICATION_CHANNEL_QUERY_KEYS.all,
    queryFn: ({ signal }) => notificationChannelService.fetchSettings(signal),
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateChannelSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChannelSettingsInput) => notificationChannelService.updateSettings(input),
    onSuccess: (settings) => {
      queryClient.setQueryData(NOTIFICATION_CHANNEL_QUERY_KEYS.all, settings);
      void queryClient.invalidateQueries({ queryKey: WHATSAPP_TEMPLATE_QUERY_KEYS.all });
    },
    meta: OWN_ERROR_UI,
  });
}

// --- student ------------------------------------------------------------------------------------

export function useNotificationPreferences() {
  return useQuery({
    queryKey: STUDENT_NOTIFICATION_QUERY_KEYS.preferences,
    queryFn: ({ signal }) => studentNotificationService.fetchPreferences(signal),
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: PreferenceValues) => studentNotificationService.updatePreferences(values),
    onSuccess: (preferences) => {
      queryClient.setQueryData(STUDENT_NOTIFICATION_QUERY_KEYS.preferences, preferences);
    },
    meta: OWN_ERROR_UI,
  });
}

export function useStudentHistoryOptions() {
  return useQuery({
    queryKey: STUDENT_NOTIFICATION_QUERY_KEYS.historyOptions,
    queryFn: ({ signal }) => studentNotificationService.fetchHistoryOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

export function useStudentNotificationHistory(query: StudentHistoryQuery) {
  return useQuery({
    queryKey: STUDENT_NOTIFICATION_QUERY_KEYS.history(query),
    queryFn: ({ signal }) => studentNotificationService.fetchHistory(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

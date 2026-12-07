import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  EMAIL_NOTIFICATION_QUERY_KEYS,
  EMAIL_TEMPLATE_QUERY_KEYS,
  emailNotificationService,
  emailTemplateService,
} from '@/services/email/email-service';
import {
  type EmailNotificationListQuery,
  type EmailTemplate,
  type EmailTemplateInput,
  type EmailTemplateListQuery,
  type EmailTemplateUpdate,
  type PreviewRequest,
  type TestEmailRequest,
} from '@/types/email';

/**
 * Email template and notification queries (oes-backend docs/email-notifications-api.md). The
 * screens render their own loading, empty and error states, so the global error toast is
 * suppressed. Expired sessions are still handled globally by the auth interceptor.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

/** The catalog of event types and placeholders changes only with a backend release. */
const OPTIONS_STALE_MS = 10 * 60_000;

export function useEmailTemplateOptions() {
  return useQuery({
    queryKey: EMAIL_TEMPLATE_QUERY_KEYS.options(),
    queryFn: ({ signal }) => emailTemplateService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

export function useEmailTemplates(query: EmailTemplateListQuery) {
  return useQuery({
    queryKey: EMAIL_TEMPLATE_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => emailTemplateService.fetchTemplates(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useEmailTemplate(id: string) {
  return useQuery({
    queryKey: EMAIL_TEMPLATE_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => emailTemplateService.fetchTemplate(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

export function useEmailTemplateVersions(id: string) {
  return useQuery({
    queryKey: EMAIL_TEMPLATE_QUERY_KEYS.versions(id),
    queryFn: ({ signal }) => emailTemplateService.fetchVersions(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

/** One version's content; fetched only while `version` is set (a version is opened). */
export function useEmailTemplateVersion(id: string, version: number | null) {
  return useQuery({
    queryKey: EMAIL_TEMPLATE_QUERY_KEYS.version(id, version ?? 0),
    queryFn: ({ signal }) => emailTemplateService.fetchVersion(id, version ?? 0, signal),
    enabled: id !== '' && version !== null,
    meta: OWN_ERROR_UI,
  });
}

/** After a change: this template is known, its versions and every list are stale. */
function useRefreshTemplate() {
  const queryClient = useQueryClient();
  return (template: EmailTemplate) => {
    queryClient.setQueryData(EMAIL_TEMPLATE_QUERY_KEYS.detail(template.id), template);
    void queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATE_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({
      queryKey: EMAIL_TEMPLATE_QUERY_KEYS.versions(template.id),
    });
  };
}

export function useCreateEmailTemplate() {
  const refresh = useRefreshTemplate();
  return useMutation({
    mutationFn: (input: EmailTemplateInput) => emailTemplateService.createTemplate(input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateEmailTemplate(id: string) {
  const refresh = useRefreshTemplate();
  return useMutation({
    mutationFn: (input: EmailTemplateUpdate) => emailTemplateService.updateTemplate(id, input),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

export function useChangeEmailTemplateStatus() {
  const refresh = useRefreshTemplate();
  return useMutation({
    mutationFn: ({
      id,
      ...change
    }: {
      id: string;
      status: 'ACTIVE' | 'INACTIVE';
      version?: number;
    }) => emailTemplateService.changeStatus(id, change),
    onSuccess: refresh,
    meta: OWN_ERROR_UI,
  });
}

/**
 * A preview stores nothing, so it is never cached: every opening renders again with the backend's
 * template engine. `request` is null while the preview is closed.
 */
export function useEmailPreview(request: PreviewRequest | null) {
  return useQuery({
    queryKey: [...EMAIL_TEMPLATE_QUERY_KEYS.all, 'preview', request],
    queryFn: () => {
      if (!request) throw new Error('No preview was requested.');
      return emailTemplateService.preview(request);
    },
    enabled: request !== null,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

export function useSendTestEmail(id: string) {
  return useMutation({
    mutationFn: (request: TestEmailRequest) => emailTemplateService.sendTest(id, request),
    meta: OWN_ERROR_UI,
  });
}

export function useEmailNotificationOptions() {
  return useQuery({
    queryKey: EMAIL_NOTIFICATION_QUERY_KEYS.options(),
    queryFn: ({ signal }) => emailNotificationService.fetchOptions(signal),
    staleTime: OPTIONS_STALE_MS,
    meta: OWN_ERROR_UI,
  });
}

export function useEmailNotifications(query: EmailNotificationListQuery) {
  return useQuery({
    queryKey: EMAIL_NOTIFICATION_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => emailNotificationService.fetchNotifications(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useEmailNotification(id: string) {
  return useQuery({
    queryKey: EMAIL_NOTIFICATION_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => emailNotificationService.fetchNotification(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

export function useStudentEmailHistory(page: number, pageSize: number) {
  return useQuery({
    queryKey: EMAIL_NOTIFICATION_QUERY_KEYS.studentHistory(page, pageSize),
    queryFn: ({ signal }) => emailNotificationService.fetchStudentHistory(page, pageSize, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

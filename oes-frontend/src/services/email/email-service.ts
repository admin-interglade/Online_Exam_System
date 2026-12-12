import { http } from '@/services/api/api-client';
import { EMAIL_NOTIFICATION_ENDPOINTS, EMAIL_TEMPLATE_ENDPOINTS } from '@/services/endpoints';
import {
  type EmailNotification,
  type EmailNotificationListQuery,
  type EmailNotificationOptions,
  type EmailNotificationSummary,
  type EmailPreview,
  type EmailTemplate,
  type EmailTemplateInput,
  type EmailTemplateListQuery,
  type EmailTemplateOptions,
  type EmailTemplateSummary,
  type EmailTemplateUpdate,
  type EmailTemplateVersion,
  type EmailTemplateVersionSummary,
  type Page,
  type PreviewRequest,
  type StudentEmail,
  type TestEmailRequest,
  type TestEmailResult,
} from '@/types/email';

import {
  parseNotification,
  parseNotificationOptions,
  parseNotificationPage,
  parsePreview,
  parseStudentEmailPage,
  parseTemplate,
  parseTemplateOptions,
  parseTemplatePage,
  parseTemplateVersion,
  parseTemplateVersions,
  parseTestResult,
} from './email-parsers';

export const EMAIL_TEMPLATE_QUERY_KEYS = {
  all: ['email-templates'] as const,
  options: () => [...EMAIL_TEMPLATE_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...EMAIL_TEMPLATE_QUERY_KEYS.all, 'list'] as const,
  list: (query: EmailTemplateListQuery) => [...EMAIL_TEMPLATE_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...EMAIL_TEMPLATE_QUERY_KEYS.all, 'detail', id] as const,
  versions: (id: string) => [...EMAIL_TEMPLATE_QUERY_KEYS.all, 'versions', id] as const,
  version: (id: string, version: number) =>
    [...EMAIL_TEMPLATE_QUERY_KEYS.versions(id), version] as const,
};

export const EMAIL_NOTIFICATION_QUERY_KEYS = {
  all: ['email-notifications'] as const,
  options: () => [...EMAIL_NOTIFICATION_QUERY_KEYS.all, 'options'] as const,
  list: (query: EmailNotificationListQuery) =>
    [...EMAIL_NOTIFICATION_QUERY_KEYS.all, 'list', query] as const,
  detail: (id: string) => [...EMAIL_NOTIFICATION_QUERY_KEYS.all, 'detail', id] as const,
  studentHistory: (page: number, pageSize: number) =>
    ['student-email-history', page, pageSize] as const,
};

const sortParam = (sort: { field: string; direction: 'asc' | 'desc' }) =>
  `${sort.direction === 'desc' ? '-' : ''}${sort.field}`;

/** Only filters that are set are sent; the backend rejects empty values. */
export function templateListParams(query: EmailTemplateListQuery): Record<string, string> {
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

export function notificationListParams(query: EmailNotificationListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: sortParam(query.sort),
  };
  if (query.q.trim() !== '') params.q = query.q.trim();
  if (query.eventType) params.eventType = query.eventType;
  if (query.recipient.trim() !== '') params.recipient = query.recipient.trim();
  if (query.status) params.status = query.status;
  if (query.from) params.from = query.from;
  if (query.to) params.to = query.to;
  if (query.referenceModule.trim() !== '') params.referenceModule = query.referenceModule.trim();
  if (query.referenceId.trim() !== '') params.referenceId = query.referenceId.trim();
  return params;
}

/** Email template management for Portal Admins. Every call throws ApiError on failure. */
export const emailTemplateService = {
  async fetchOptions(signal?: AbortSignal): Promise<EmailTemplateOptions> {
    return parseTemplateOptions(
      await http.get<unknown>(EMAIL_TEMPLATE_ENDPOINTS.options, { signal }),
    );
  },

  async fetchTemplates(
    query: EmailTemplateListQuery,
    signal?: AbortSignal,
  ): Promise<Page<EmailTemplateSummary>> {
    return parseTemplatePage(
      await http.get<unknown>(EMAIL_TEMPLATE_ENDPOINTS.list, {
        signal,
        params: templateListParams(query),
      }),
    );
  },

  async fetchTemplate(id: string, signal?: AbortSignal): Promise<EmailTemplate> {
    return parseTemplate(await http.get<unknown>(EMAIL_TEMPLATE_ENDPOINTS.detail(id), { signal }));
  },

  async createTemplate(input: EmailTemplateInput): Promise<EmailTemplate> {
    return parseTemplate(await http.post<unknown>(EMAIL_TEMPLATE_ENDPOINTS.list, input));
  },

  async updateTemplate(id: string, input: EmailTemplateUpdate): Promise<EmailTemplate> {
    return parseTemplate(await http.put<unknown>(EMAIL_TEMPLATE_ENDPOINTS.detail(id), input));
  },

  /** Activates the latest version (or `version`), or deactivates the template. */
  async changeStatus(
    id: string,
    change: { status: 'ACTIVE' | 'INACTIVE'; version?: number },
  ): Promise<EmailTemplate> {
    return parseTemplate(await http.patch<unknown>(EMAIL_TEMPLATE_ENDPOINTS.status(id), change));
  },

  async fetchVersions(id: string, signal?: AbortSignal): Promise<EmailTemplateVersionSummary[]> {
    return parseTemplateVersions(
      await http.get<unknown>(EMAIL_TEMPLATE_ENDPOINTS.versions(id), { signal }),
    );
  },

  async fetchVersion(
    id: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<EmailTemplateVersion> {
    return parseTemplateVersion(
      await http.get<unknown>(EMAIL_TEMPLATE_ENDPOINTS.version(id, version), { signal }),
    );
  },

  /** Rendered by the backend's template engine with sample data. Nothing is stored. */
  async preview(request: PreviewRequest): Promise<EmailPreview> {
    if (request.kind === 'saved') {
      return parsePreview(
        await http.post<unknown>(
          EMAIL_TEMPLATE_ENDPOINTS.preview(request.templateId),
          request.version === undefined ? {} : { version: request.version },
        ),
      );
    }
    if (request.templateId) {
      return parsePreview(
        await http.post<unknown>(EMAIL_TEMPLATE_ENDPOINTS.preview(request.templateId), {
          content: request.content,
        }),
      );
    }
    return parsePreview(
      await http.post<unknown>(EMAIL_TEMPLATE_ENDPOINTS.previewDraft, {
        eventType: request.eventType,
        ...request.content,
      }),
    );
  },

  async sendTest(id: string, request: TestEmailRequest): Promise<TestEmailResult> {
    return parseTestResult(await http.post<unknown>(EMAIL_TEMPLATE_ENDPOINTS.test(id), request));
  },
};

/** Email notification history for administrators, and a student's own email history. */
export const emailNotificationService = {
  async fetchOptions(signal?: AbortSignal): Promise<EmailNotificationOptions> {
    return parseNotificationOptions(
      await http.get<unknown>(EMAIL_NOTIFICATION_ENDPOINTS.options, { signal }),
    );
  },

  async fetchNotifications(
    query: EmailNotificationListQuery,
    signal?: AbortSignal,
  ): Promise<Page<EmailNotificationSummary>> {
    return parseNotificationPage(
      await http.get<unknown>(EMAIL_NOTIFICATION_ENDPOINTS.list, {
        signal,
        params: notificationListParams(query),
      }),
    );
  },

  async fetchNotification(id: string, signal?: AbortSignal): Promise<EmailNotification> {
    return parseNotification(
      await http.get<unknown>(EMAIL_NOTIFICATION_ENDPOINTS.detail(id), { signal }),
    );
  },

  async fetchStudentHistory(
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<Page<StudentEmail>> {
    return parseStudentEmailPage(
      await http.get<unknown>(EMAIL_NOTIFICATION_ENDPOINTS.studentHistory, {
        signal,
        params: { page: String(page), pageSize: String(pageSize) },
      }),
    );
  },
};

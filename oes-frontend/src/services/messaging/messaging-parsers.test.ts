import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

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
  parseWhatsappTemplateList,
} from './messaging-parsers';
import {
  messageFilterParams,
  messageListParams,
  smsTemplateListParams,
  studentHistoryParams,
} from './messaging-service';

/* Payloads written after the backend's serializers (oes-backend sms-templates and
 * message-notifications services), each with extra fields a response must never leak. */

const VALIDATION = {
  valid: false,
  characterCount: 61,
  encoding: 'GSM_7',
  segments: 1,
  usedPlaceholders: ['studentName'],
  unsupportedPlaceholders: ['coupon'],
  invalidPlaceholders: [],
  missingRequiredPlaceholders: ['otp'],
  dltValidation: { valid: false, message: 'Enter the DLT template ID.' },
};
const PLACEHOLDER = { name: 'otp', description: 'One-time password', required: true, sample: '' };
const TEMPLATE_SUMMARY = {
  id: 't-1',
  templateName: 'Login OTP',
  eventType: 'LOGIN_OTP',
  eventLabel: 'Login OTP',
  language: 'en',
  languageLabel: 'English',
  version: 2,
  templateText: 'Hello {{studentName}}',
  dltTemplateId: null,
  status: 'ACTIVE',
  latestVersionStatus: 'DRAFT',
  activeVersion: 1,
  createdBy: { id: 'u-1', name: null },
  createdAt: '2026-12-07T06:00:00.000Z',
  updatedAt: '2026-12-07T06:10:00.000Z',
};
const TEMPLATE = {
  ...TEMPLATE_SUMMARY,
  dltApprovedText: null,
  updatedBy: null,
  validation: VALIDATION,
  placeholders: [PLACEHOLDER],
};
const pagination = { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 };

const NOTIFICATION_SUMMARY = {
  notificationId: 'n-1',
  reference: 'MN-000007',
  eventType: 'PAYMENT_SUCCESS',
  eventLabel: 'Payment successful',
  channel: 'SMS',
  recipientPhone: '******3210',
  templateName: 'Payment receipt',
  templateVersion: 3,
  provider: 'mock',
  providerMessageId: 'msg-1',
  status: 'FAILED',
  createdAt: '2026-12-07T06:00:00.000Z',
  sentAt: null,
  deliveredAt: null,
  retryCount: 2,
  failureReason: 'The number is not reachable.',
  fallback: {
    status: 'SENT',
    emailNotificationId: 'e-1',
    emailReference: 'EN-000042',
    emailStatus: 'DELIVERED',
    detail: null,
  },
  allowedActions: ['RETRY', 'DELETE'],
  // Never part of the model, whatever a response carries.
  apiKey: 'secret',
  payload: { otp: '123456' },
};
const NOTIFICATION = {
  ...NOTIFICATION_SUMMARY,
  recipientUserId: 'u-9',
  recipientName: 'Asha Rao',
  language: 'en',
  description: '',
  sensitive: false,
  referenceModule: 'payments',
  referenceId: 'pay-9',
  queuedAt: '2026-12-07T06:00:00.000Z',
  readAt: null,
  failedAt: '2026-12-07T06:03:00.000Z',
  expiresAt: null,
  attemptCount: 3,
  manualRetryCount: 0,
  nextAttemptAt: null,
  failure: { code: 'UNREACHABLE', reason: 'The number is not reachable.' },
  attempts: [
    {
      attemptNumber: 1,
      outcome: 'FAILED',
      provider: 'mock',
      providerMessageId: null,
      errorCode: 'UNREACHABLE',
      errorMessage: null,
      startedAt: '2026-12-07T06:00:01.000Z',
      finishedAt: '2026-12-07T06:00:02.000Z',
    },
  ],
  statusHistory: [
    {
      fromStatus: null,
      toStatus: 'QUEUED',
      source: 'SYSTEM',
      detail: null,
      occurredAt: '2026-12-07T06:00:00.000Z',
    },
  ],
};

const shapeError = (run: () => unknown) => {
  expect(run).toThrow(ApiError);
};

describe('SMS and WhatsApp template parsers', () => {
  it('reads options, a page, a template, its versions and a preview', () => {
    const options = parseSmsTemplateOptions({
      data: {
        eventTypes: [
          {
            code: 'LOGIN_OTP',
            label: 'Login OTP',
            description: '',
            mandatory: true,
            emailFallback: false,
            placeholders: [PLACEHOLDER],
          },
        ],
        languages: [{ code: 'en', label: 'English' }],
        statuses: ['DRAFT', 'ACTIVE', 'INACTIVE'],
        saveStatuses: ['DRAFT', 'INACTIVE'],
        dltRequired: true,
        limits: { templateName: 150, templateText: 1000, dltTemplateId: 30, dltApprovedText: 1000 },
      },
    });
    expect(options.eventTypes[0]).toMatchObject({ mandatory: true, emailFallback: false });
    expect(options.eventTypes[0]?.placeholders[0]?.sample).toBe('');
    expect(options.dltRequired).toBe(true);

    const page = parseSmsTemplatePage({ data: [TEMPLATE_SUMMARY], meta: { pagination } });
    expect(page.items[0]).toMatchObject({ id: 't-1', status: 'ACTIVE', activeVersion: 1 });
    expect(page.page.totalItems).toBe(1);

    const template = parseSmsTemplate({ data: TEMPLATE });
    expect(template.validation).toEqual(VALIDATION);
    expect(template.createdBy).toEqual({ id: 'u-1', name: null });
    expect(template.updatedBy).toBeNull();

    const versions = parseSmsTemplateVersions({
      data: [
        {
          version: 1,
          templateText: 'Hi',
          dltTemplateId: '1107',
          status: 'ACTIVE',
          isActive: true,
          createdBy: null,
          createdAt: '2026-12-01T06:00:00.000Z',
          updatedAt: '2026-12-01T06:00:00.000Z',
          activatedAt: '2026-12-01T07:00:00.000Z',
        },
      ],
    });
    expect(versions[0]).toMatchObject({ version: 1, isActive: true });

    const preview = parseSmsPreview({
      data: {
        version: null,
        text: 'Hello Asha Rao',
        characterCount: 14,
        encoding: 'GSM_7',
        segments: 1,
        sampleData: { studentName: 'Asha Rao' },
        unresolvedPlaceholders: [],
        validation: { ...VALIDATION, valid: true },
      },
    });
    expect(preview).toMatchObject({ version: null, text: 'Hello Asha Rao', segments: 1 });
    expect(preview.validation.valid).toBe(true);
  });

  it('refuses a template whose status or validation is not what the backend defines', () => {
    shapeError(() => parseSmsTemplate({ data: { ...TEMPLATE, status: 'APPROVED' } }));
    shapeError(() => parseSmsTemplate({ data: { ...TEMPLATE, validation: { valid: 'yes' } } }));
    shapeError(() => parseSmsTemplatePage({ data: [TEMPLATE_SUMMARY] }));
    shapeError(() => parseSmsPreview({ data: { text: 'Hi' } }));
  });

  it('reads WhatsApp templates with the approval the provider reported', () => {
    const list = parseWhatsappTemplateList({
      data: {
        available: true,
        enabled: false,
        provider: 'mock',
        lastSyncedAt: null,
        canManage: false,
        templates: [
          {
            templateId: 'w-1',
            templateName: 'exam_reminder',
            language: 'en',
            languageLabel: 'English',
            body: 'Hi {{1}}',
            variableCount: 1,
            approvalStatus: 'PENDING',
            listedByProvider: true,
            eventType: null,
            eventLabel: null,
            variables: [],
            isActive: false,
            activationBlockers: ['The provider has not approved this template.'],
            syncedAt: '2026-12-07T06:00:00.000Z',
            updatedAt: '2026-12-07T06:00:00.000Z',
          },
        ],
        eventTypes: [
          {
            code: 'EXAM_REMINDER',
            label: 'Exam reminder',
            placeholders: [{ name: 'studentName', description: '', required: true }],
          },
        ],
      },
    });
    expect(list.canManage).toBe(false);
    expect(list.templates[0]).toMatchObject({
      approvalStatus: 'PENDING',
      activationBlockers: ['The provider has not approved this template.'],
    });
    shapeError(() =>
      parseWhatsappTemplateList({
        data: { ...list, templates: [{ ...list.templates[0], approvalStatus: 'OK' }] },
      }),
    );
  });
});

describe('notification parsers', () => {
  it('keeps only known fields and known actions of a notification', () => {
    const page = parseMessageNotificationPage({
      data: [NOTIFICATION_SUMMARY],
      meta: { pagination },
    });
    const item = page.items[0];
    expect(item?.allowedActions).toEqual(['RETRY']);
    expect(item?.fallback).toMatchObject({ status: 'SENT', emailNotificationId: 'e-1' });
    expect(item).not.toHaveProperty('apiKey');
    expect(item).not.toHaveProperty('payload');

    const detail = parseMessageNotification({ data: NOTIFICATION });
    expect(detail.attempts).toHaveLength(1);
    expect(detail.statusHistory[0]?.fromStatus).toBeNull();
    expect(detail.failure).toEqual({ code: 'UNREACHABLE', reason: 'The number is not reachable.' });
    expect(JSON.stringify(detail)).not.toContain('123456');

    expect(
      parseMessageNotification({ data: { ...NOTIFICATION, allowedActions: [] } }).allowedActions,
    ).toEqual([]);
  });

  it('refuses an unknown status, channel or fallback status', () => {
    shapeError(() => parseMessageNotification({ data: { ...NOTIFICATION, status: 'DONE' } }));
    shapeError(() => parseMessageNotification({ data: { ...NOTIFICATION, channel: 'PUSH' } }));
    shapeError(() =>
      parseMessageNotification({
        data: { ...NOTIFICATION, fallback: { ...NOTIFICATION.fallback, status: 'MAYBE' } },
      }),
    );
    shapeError(() => parseMessageNotification({ data: { ...NOTIFICATION, retryCount: -1 } }));
  });

  it('reads options and the summary, with rates that may be missing', () => {
    const options = parseMessageNotificationOptions({
      data: {
        eventTypes: [{ code: 'PAYMENT_SUCCESS', label: 'Payment successful' }],
        channels: [{ code: 'SMS', label: 'SMS' }],
        statuses: ['QUEUED', 'FAILED'],
        providers: ['mock'],
        fallbackStatuses: ['NOT_REQUIRED', 'SENT'],
        timeZone: 'Asia/Kolkata',
        canRetry: false,
      },
    });
    expect(options).toMatchObject({ canRetry: false, timeZone: 'Asia/Kolkata' });

    const summary = {
      range: { from: '2026-11-08', to: '2026-12-07', timeZone: 'Asia/Kolkata' },
      totals: {
        total: 10,
        smsSent: 6,
        whatsappSent: 2,
        delivered: 7,
        failed: 2,
        pending: 1,
        successRate: 77.8,
        failureRate: null,
        needsReview: 2,
      },
      byChannel: [
        {
          channel: 'SMS',
          label: 'SMS',
          total: 8,
          sent: 6,
          delivered: 5,
          failed: 2,
          pending: 1,
          successRate: null,
        },
      ],
      byStatus: [{ status: 'DELIVERED', count: 7 }],
      daily: [{ date: '2026-12-07', total: 10, delivered: 7, failed: 2, pending: 1 }],
    };
    const parsed = parseMessageSummary({ data: summary });
    expect(parsed.totals).toMatchObject({ successRate: 77.8, failureRate: null });
    expect(parsed.byChannel[0]?.successRate).toBeNull();
    shapeError(() =>
      parseMessageSummary({ data: { ...summary, totals: { ...summary.totals, total: '10' } } }),
    );
  });
});

describe('channel and student parsers', () => {
  const SETTINGS = {
    sms: {
      enabled: true,
      provider: 'mock',
      senderId: 'OESEXM',
      dltEntityId: null,
      dltRequired: true,
      dltStatus: 'INCOMPLETE',
      activeTemplateCount: 4,
      apiKey: 'secret-key',
    },
    whatsapp: {
      available: false,
      enabled: false,
      provider: null,
      approvedTemplateCount: 0,
      activeTemplateCount: 0,
      accessToken: 'secret-token',
    },
    webhook: { status: 'WAITING', lastReceivedAt: null, lastProvider: null, secret: 'whsec' },
    updatedAt: null,
    updatedBy: null,
    canManage: true,
  };

  it('reads the channel configuration and never a credential', () => {
    const settings = parseChannelSettings({ data: SETTINGS });
    expect(settings.sms).toEqual({
      enabled: true,
      provider: 'mock',
      senderId: 'OESEXM',
      dltEntityId: null,
      dltRequired: true,
      dltStatus: 'INCOMPLETE',
      activeTemplateCount: 4,
    });
    expect(JSON.stringify(settings)).not.toMatch(/secret|whsec/);
    shapeError(() => parseChannelSettings({ data: { ...SETTINGS, webhook: { status: 'FINE' } } }));
  });

  it('reads preferences, mandatory events and the history', () => {
    const preferences = parsePreferences({
      data: {
        preferences: { sms: true, whatsapp: false, email: true, promotional: false },
        mandatory: [{ code: 'LOGIN_OTP', label: 'Login OTP', description: '' }],
        unavailableChannels: ['WHATSAPP'],
        updatedAt: null,
      },
    });
    expect(preferences.preferences).toEqual({
      sms: true,
      whatsapp: false,
      email: true,
      promotional: false,
    });
    expect(preferences.unavailableChannels).toEqual(['WHATSAPP']);
    shapeError(() =>
      parsePreferences({
        data: { preferences: { sms: 1 }, mandatory: [], unavailableChannels: [] },
      }),
    );

    const row = {
      id: 'n-1',
      eventType: 'EXAM_RESULT',
      eventLabel: 'Exam result',
      channel: 'EMAIL',
      recipient: 'a***@example.com',
      status: 'BOUNCED',
      description: '',
      sentAt: null,
      createdAt: '2026-12-07T06:00:00.000Z',
    };
    const history = parseStudentNotificationPage({ data: [row], meta: { pagination } });
    expect(history.items[0]).toEqual(row);
    shapeError(() =>
      parseStudentNotificationPage({ data: [{ ...row, channel: 'PUSH' }], meta: { pagination } }),
    );
    expect(
      parseStudentHistoryOptions({
        data: { channels: [{ code: 'SMS', label: 'SMS' }], timeZone: 'Asia/Kolkata' },
      }).timeZone,
    ).toBe('Asia/Kolkata');
  });
});

describe('request parameters', () => {
  it('sends only the filters that are set', () => {
    expect(
      smsTemplateListParams({
        q: '  otp ',
        eventType: null,
        language: 'en',
        status: null,
        page: 2,
        pageSize: 50,
        sort: { field: 'updatedAt', direction: 'desc' },
      }),
    ).toEqual({ page: '2', pageSize: '50', sort: '-updatedAt', q: 'otp', language: 'en' });

    const filters = {
      eventType: null,
      channel: 'SMS' as const,
      status: 'FAILED' as const,
      provider: null,
      recipient: ' 3210 ',
      from: '2026-12-01',
      to: null,
    };
    expect(messageFilterParams(filters)).toEqual({
      channel: 'SMS',
      status: 'FAILED',
      recipient: '3210',
      from: '2026-12-01',
    });
    expect(
      messageListParams({
        ...filters,
        q: '',
        page: 1,
        pageSize: 20,
        sort: { field: 'createdAt', direction: 'asc' },
      }),
    ).toEqual({
      page: '1',
      pageSize: '20',
      sort: 'createdAt',
      channel: 'SMS',
      status: 'FAILED',
      recipient: '3210',
      from: '2026-12-01',
    });
    expect(
      studentHistoryParams({ channel: null, from: null, to: '2026-12-07', page: 3, pageSize: 10 }),
    ).toEqual({ page: '3', pageSize: '10', to: '2026-12-07' });
  });
});

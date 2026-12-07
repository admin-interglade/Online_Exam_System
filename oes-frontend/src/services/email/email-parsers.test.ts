import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { type EmailNotificationListQuery } from '@/types/email';

import samples from './email-api-samples.json';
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
import { notificationListParams, templateListParams } from './email-service';

const NOTIFICATION_DEFAULTS: EmailNotificationListQuery = {
  q: '',
  eventType: null,
  recipient: '',
  status: null,
  from: null,
  to: null,
  referenceModule: '',
  referenceId: '',
  page: 1,
  pageSize: 20,
  sort: { field: 'createdAt', direction: 'desc' },
};

/*
 * `email-api-samples.json` holds responses recorded from the backend's own integration suite
 * (oes-backend tests/integration/email-notifications.test.ts), so these parsers are checked
 * against what the API really returns, not against a hand-written guess.
 */
describe('email parsers against recorded backend responses', () => {
  it('reads template options, a page, a template and its versions', () => {
    const options = parseTemplateOptions(samples.templateOptions);
    expect(options.eventTypes[0]?.placeholders[0]).toEqual(
      expect.objectContaining({
        name: expect.any(String) as string,
        required: expect.any(Boolean) as boolean,
      }),
    );
    expect(options.saveStatuses).toEqual(['DRAFT', 'INACTIVE']);
    expect(options.limits.subject).toBeGreaterThan(0);

    const page = parseTemplatePage(samples.templatePage);
    expect(page.items).toHaveLength(samples.templatePage.data.length);
    expect(page.page.totalItems).toBe(samples.templatePage.meta.pagination.totalItems);

    for (const payload of [samples.template, samples.statusChange]) {
      const template = parseTemplate(payload);
      expect(template.id).toBe(payload.data.id);
      expect(template.validation.valid).toBe(payload.data.validation.valid);
      expect(template.placeholders.length).toBeGreaterThan(0);
    }
    const versions = parseTemplateVersions(samples.templateVersions);
    expect(versions.filter((version) => version.isActive).length).toBeLessThanOrEqual(1);
    expect(parseTemplateVersion(samples.templateVersion).htmlBody).toBe(
      samples.templateVersion.data.htmlBody,
    );
  });

  it('reads previews and a test-email result', () => {
    expect(parsePreview(samples.preview).html).toBe(samples.preview.data.html);
    const draft = parsePreview(samples.draftPreview);
    expect(draft.version).toBeNull();
    expect(draft.sampleData).toEqual(samples.draftPreview.data.sampleData);
    expect(parseTestResult(samples.testResult)).toMatchObject({ status: 'SENT' });
  });

  it('reads notification options, a page, a detail and a student history', () => {
    expect(parseNotificationOptions(samples.notificationOptions).timeZone).toBe(
      samples.notificationOptions.data.timeZone,
    );
    const page = parseNotificationPage(samples.notificationPage);
    expect(page.items[0]?.reference).toMatch(/^EN-/);
    const detail = parseNotification(samples.notification);
    expect(detail.attempts).toHaveLength(samples.notification.data.attempts.length);
    expect(detail.statusHistory).toHaveLength(samples.notification.data.statusHistory.length);
    expect(detail.retryCount).toBe(samples.notification.data.retryCount);

    const own = parseStudentEmailPage(samples.studentHistory);
    expect(Object.keys(own.items[0] ?? {}).sort()).toEqual(
      ['createdAt', 'eventLabel', 'eventType', 'id', 'sentAt', 'status', 'subject'].sort(),
    );
  });

  it('refuses a malformed response instead of guessing', () => {
    expect(() =>
      parseTemplatePage({ data: [{ id: 't-1' }], meta: samples.templatePage.meta }),
    ).toThrow(ApiError);
    expect(() =>
      parseNotification({ data: { ...samples.notification.data, status: 'OPENED' } }),
    ).toThrow(ApiError);
  });
});

describe('email list parameters', () => {
  it('sends only the filters that are set', () => {
    expect(
      templateListParams({
        q: '  receipt ',
        eventType: null,
        language: 'en',
        status: null,
        page: 2,
        pageSize: 20,
        sort: { field: 'updatedAt', direction: 'desc' },
      }),
    ).toEqual({ page: '2', pageSize: '20', sort: '-updatedAt', q: 'receipt', language: 'en' });
    expect(notificationListParams(NOTIFICATION_DEFAULTS)).toEqual({
      page: '1',
      pageSize: '20',
      sort: '-createdAt',
    });
    expect(
      notificationListParams({
        ...NOTIFICATION_DEFAULTS,
        recipient: 'asha@',
        status: 'FAILED',
        from: '2026-12-01',
        to: '2026-12-07',
        referenceModule: 'payments',
        referenceId: 'pay-9',
      }),
    ).toMatchObject({
      recipient: 'asha@',
      status: 'FAILED',
      from: '2026-12-01',
      to: '2026-12-07',
      referenceModule: 'payments',
      referenceId: 'pay-9',
    });
  });
});
